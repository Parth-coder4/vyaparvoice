"""
VyaparVoice v2.0 - Multilingual Voice AI Service.
Contract Version: v2.0 (FEAT-1, R1, NFR1, NFR4, C2, C4).

Constraints & Capabilities:
1. Zero LLM Arithmetic (C2):
   External models (Sarvam STT, Groq whisper-large-v3-turbo, HF ASR Worker) are used ONLY
   for speech-to-text transcription. All canonicalization, slot extraction, numeric prices,
   conversions, FEFO batch picks, and totals execute deterministically via
   hinglish_canonicalizer -> hinglish_parser -> unit_fefo_engine.
2. Offline Graceful Degradation (NFR4, Q12):
   When SARVAM_API_KEY, GROQ_API_KEY, and HF_ASR_WORKER_URL are absent OR if network fails,
   gracefully flags engine_mode="offline_fallback" or fallback_browser_tts=True,
   delegating to HinglishParser with zero silent errors.
3. Render-Safe Audio Preprocessing:
   Validates and normalizes mobile/browser audio via audio_preprocessor.preprocess_audio
   before hitting paid cloud ASR, rejecting ultra-short/silent payloads early.
4. Dynamic Romanized Hinglish Prompts:
   Seeds Groq Whisper with top 25 active StoreMode SKU names/aliases + Indian fractions
   and omits `language="hi"` so mixed Hinglish/English retail terms transcribe cleanly.
"""

import logging
import os
import time
from typing import Optional, List, Dict, Any, Tuple, Literal
import aiosqlite
import httpx

from apps.api.app.core.config import settings
from apps.api.app.services.audio_preprocessor import (
    PreprocessedAudio,
    RETRY_MESSAGE_HI,
    preprocess_audio,
)
from apps.api.app.services.catalog_service import CatalogService, SkuItem
from apps.api.app.mocks.voice_ocr_stubs import (
    StoreMode,
    VoiceParseRequest as StubVoiceParseRequest,
    VoiceParseResponse as StubVoiceParseResponse,
    VoiceTtsRequest,
    VoiceTtsResponse,
    VoiceRepriceRequest,
    VoiceRepriceResponse,
)
from apps.api.app.services.hinglish_canonicalizer import canonicalize_hinglish
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.services.phonetic_matcher import CANONICAL_SKUS
from apps.api.app.services.unit_fefo_engine import normalize_bulk_to_loose

logger = logging.getLogger("vyaparvoice_voice_ai")

# 1-second silent WAV base64 placeholder for offline fallback
OFFLINE_DUMMY_WAV_B64 = "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="

EngineMode = Literal[
    "web_speech",
    "browser_web_speech",
    "sarvam_hinglish",
    "groq_hinglish",
    "hf_asr_fallback",
    "offline_fallback",
]

INDIAN_FRACTION_PRIMER = (
    "paav, aadha, pauna, sava, dedh, dhai, peti, goli, capsule, tablet, patta, strip, meter, kilo, "
    "rupaye, wala, udhaar, khate mein, cash, UPI, nahi, hata do, cancel, jodo"
)

MAX_TTS_WORDS = 14


class VoiceParseRequest(StubVoiceParseRequest):
    """Extended voice parse request accepting optional `mime_type`."""

    mime_type: Optional[str] = "audio/webm"


class VoiceParseResponse(StubVoiceParseResponse):
    """Extended voice parse response with explicit ASR engine_mode."""

    engine_mode: EngineMode


def format_shopkeeper_tts_reply(text: str, max_words: int = MAX_TTS_WORDS) -> str:
    """Format a natural, crisp Hinglish shopkeeper confirmation (<= 14 words)."""
    cleaned = " ".join((text or "").strip().split())
    if not cleaned:
        return "Ji, bill update ho gaya."
    words = cleaned.split(" ")
    if len(words) <= max_words:
        return cleaned
    trimmed = " ".join(words[:max_words]).rstrip(",;:")
    if not trimmed.endswith((".", "!", "?")):
        trimmed += "."
    return trimmed


class GroqQuotaExceededError(Exception):
    """Raised when Groq Whisper returns HTTP 429 / rate limit."""

    def __init__(self, retry_after: int = 60, message: str = "GROQ_QUOTA_EXCEEDED"):
        self.retry_after = max(1, int(retry_after))
        super().__init__(message)


class VoiceAiService:
    """
    Voice AI orchestration service. Dispatches across Sarvam Hinglish STT,
    Groq whisper-large-v3-turbo, private HF ASR worker, and deterministic
    offline edge parser based on key presence and network status.
    """

    def __init__(self, catalog: Optional[List[SkuItem]] = None):
        self.catalog = catalog or CANONICAL_SKUS
        self.offline_parser = HinglishParser(self.catalog)

    @staticmethod
    def _resolve_effective_mime(req: StubVoiceParseRequest) -> Optional[str]:
        """Resolve MIME type from `audio_mime`, data URI header, or `mime_type`."""
        audio_mime = getattr(req, "audio_mime", None)
        if isinstance(audio_mime, str) and audio_mime.strip():
            return audio_mime.strip()
        audio_b64 = getattr(req, "audio_b64", None)
        if isinstance(audio_b64, str) and audio_b64.lstrip().lower().startswith("data:"):
            return None
        mime_type = getattr(req, "mime_type", None)
        if isinstance(mime_type, str) and mime_type.strip():
            return mime_type.strip()
        return "audio/webm"

    @staticmethod
    def _build_groq_hinglish_prompt(mode: StoreMode, catalog: List[SkuItem]) -> str:
        """
        Build a dynamic Romanized Hinglish prompt primer seeded with the top 25
        active StoreMode SKU names/aliases and Indian retail fractions.
        """
        mode_skus = [
            sku
            for sku in catalog
            if getattr(sku, "mode", None) == mode and getattr(sku, "is_active", True)
        ][:25]
        if not mode_skus:
            mode_skus = list(catalog)[:25]

        sku_terms: List[str] = []
        for sku in mode_skus:
            name = (getattr(sku, "name", "") or "").strip()
            if name:
                sku_terms.append(name)
            aliases = getattr(sku, "aliases", None) or []
            if aliases:
                first_alias = str(aliases[0]).strip()
                if first_alias and first_alias.lower() != name.lower():
                    sku_terms.append(first_alias)

        sku_part = ", ".join(sku_terms[:35])
        return f"VyaparVoice {mode}: {sku_part}. {INDIAN_FRACTION_PRIMER}."

    async def _transcribe_sarvam(self, audio: PreprocessedAudio) -> Optional[str]:
        """Priority 1: Sarvam Hinglish STT (saaras:v2, timeout 4.5s)."""
        api_key = getattr(settings, "SARVAM_API_KEY", None)
        if not api_key:
            return None

        try:
            async with httpx.AsyncClient(timeout=4.5) as client:
                files = {
                    "file": (audio.filename, audio.audio_bytes, audio.content_type)
                }
                data = {
                    "model": "saaras:v2",
                    "language_code": "hi-IN",
                }
                headers = {"api-subscription-key": api_key}
                resp = await client.post(
                    "https://api.sarvam.ai/speech-to-text",
                    headers=headers,
                    files=files,
                    data=data,
                )
                if resp.status_code == 200:
                    payload = resp.json()
                    text = (payload.get("transcript") or payload.get("text") or "").strip()
                    return text or None
                logger.warning(f"Sarvam STT returned HTTP {resp.status_code}: {resp.text}")
        except Exception as exc:
            logger.warning(f"Sarvam STT transcription failed: {exc}")
        return None

    async def _transcribe_groq(
        self,
        audio: PreprocessedAudio,
        mode: StoreMode,
        catalog: List[SkuItem],
    ) -> Optional[str]:
        """
        Priority 2: Groq whisper-large-v3 with temperature=0.0,
        omitting `language` and injecting a dynamic Romanized Hinglish prompt.
        Raises GroqQuotaExceededError on HTTP 429 so the router returns structured 429 JSON.
        """
        api_key = getattr(settings, "GROQ_API_KEY", None)
        if not api_key:
            return None

        prompt = self._build_groq_hinglish_prompt(mode, catalog)
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                files = {
                    "file": (audio.filename, audio.audio_bytes, audio.content_type)
                }
                data = {
                    "model": "whisper-large-v3",
                    "prompt": prompt,
                    "temperature": "0.0",
                    "response_format": "json",
                }
                headers = {"Authorization": f"Bearer {api_key}"}
                resp = await client.post(
                    "https://api.groq.com/openai/v1/audio/transcriptions",
                    headers=headers,
                    files=files,
                    data=data,
                )
                if resp.status_code == 200:
                    text = (resp.json().get("text") or "").strip()
                    return text or None
                if resp.status_code == 429:
                    raw_retry = None
                    resp_headers = getattr(resp, "headers", None)
                    if resp_headers and hasattr(resp_headers, "get"):
                        raw_retry = resp_headers.get("retry-after") or resp_headers.get("Retry-After")
                    try:
                        retry_after = int(float(raw_retry)) if raw_retry is not None else 60
                    except (TypeError, ValueError):
                        retry_after = 60
                    logger.warning(
                        "Groq Whisper rate limited (HTTP 429, retry_after=%ss): %s",
                        retry_after,
                        resp.text,
                    )
                    raise GroqQuotaExceededError(retry_after=retry_after)
                logger.warning(f"Groq Whisper returned HTTP {resp.status_code}: {resp.text}")
        except GroqQuotaExceededError:
            raise
        except Exception as exc:
            if type(exc).__name__ == "RateLimitError":
                raise GroqQuotaExceededError(retry_after=60) from exc
            logger.warning(f"Groq Whisper transcription failed: {exc}")
        return None

    async def _transcribe_hf_worker(
        self,
        audio: PreprocessedAudio,
        mode: StoreMode,
    ) -> Optional[str]:
        """Priority 3: Private HF Space ASR worker with optional Bearer token (timeout 15s)."""
        worker_url = getattr(settings, "HF_ASR_WORKER_URL", None) or os.getenv("HF_ASR_WORKER_URL")
        if not worker_url:
            return None

        hf_token = getattr(settings, "HF_TOKEN", None) or os.getenv("HF_TOKEN")
        headers: Dict[str, str] = {}
        if hf_token:
            headers["Authorization"] = f"Bearer {hf_token}"

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                files = {
                    "file": (audio.filename, audio.audio_bytes, audio.content_type)
                }
                data = {"mode": mode}
                resp = await client.post(
                    worker_url,
                    headers=headers,
                    files=files,
                    data=data,
                )
                if resp.status_code == 200:
                    payload = resp.json()
                    text = (payload.get("text") or payload.get("transcript") or "").strip()
                    return text or None
                logger.warning(f"HF ASR worker returned HTTP {resp.status_code}: {resp.text}")
        except Exception as exc:
            logger.warning(f"HF ASR worker transcription failed: {exc}")
        return None

    async def _load_store_parser(
        self,
        store_id: Optional[str],
        db: Optional[aiosqlite.Connection],
    ) -> HinglishParser:
        """
        Loads store-scoped SKUs from SQLite when db & store_id are provided so voice
        parsing strictly reflects the merchant's actual inventory.
        """
        if db is None or not store_id:
            return self.offline_parser
        try:
            catalog_res = await CatalogService(db).get_skus(store_id=store_id)
            return HinglishParser(catalog=catalog_res.items, allow_empty=True)
        except Exception as exc:
            logger.warning("Failed to load store-scoped catalog for %s: %s", store_id, exc)
            return self.offline_parser

    async def parse_voice(
        self,
        req: StubVoiceParseRequest,
        store_id: Optional[str] = None,
        db: Optional[aiosqlite.Connection] = None,
    ) -> VoiceParseResponse:
        """
        Parses voice input into structured deltas, clarifications, or substitutes.
        Runs audio preprocessing, ASR priority chain (Sarvam -> Groq -> HF Worker),
        and deterministic hinglish_canonicalizer -> hinglish_parser -> unit_fefo_engine.
        """
        t0 = time.perf_counter()
        raw_transcript = (req.transcript or "").strip()
        audio_b64 = (req.audio_b64 or "").strip()
        engine_mode: EngineMode = "offline_fallback"

        parser = await self._load_store_parser(store_id, db)

        # Step 1: Audio preprocessing & ASR Priority Chain
        # Zero-Groq Guarantee: when transcript is non-empty and audio_b64 is empty/omitted,
        # never invoke Sarvam, Groq, or HF ASR; run deterministic Hinglish pipeline directly.
        if raw_transcript and not audio_b64:
            engine_mode = "web_speech"
        elif audio_b64 and not raw_transcript:
            effective_mime = self._resolve_effective_mime(req)
            preprocessed = await preprocess_audio(
                audio_b64=audio_b64,
                mime_type=effective_mime,
            )
            if not preprocessed.is_valid:
                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                return VoiceParseResponse(
                    normalized_transcript="",
                    latency_ms=latency_ms,
                    engine_mode="offline_fallback",
                    deltas=[],
                    tts_reply_hi=preprocessed.retry_message_hi or RETRY_MESSAGE_HI,
                )

            asr_text: Optional[str] = None
            if getattr(settings, "SARVAM_API_KEY", None):
                asr_text = await self._transcribe_sarvam(preprocessed)
                if asr_text:
                    engine_mode = "sarvam_hinglish"

            if not asr_text and getattr(settings, "GROQ_API_KEY", None):
                asr_text = await self._transcribe_groq(
                    preprocessed,
                    mode=req.mode,
                    catalog=parser.catalog,
                )
                if asr_text:
                    engine_mode = "groq_hinglish"

            hf_url = getattr(settings, "HF_ASR_WORKER_URL", None) or os.getenv("HF_ASR_WORKER_URL")
            if not asr_text and hf_url:
                asr_text = await self._transcribe_hf_worker(preprocessed, mode=req.mode)
                if asr_text:
                    engine_mode = "hf_asr_fallback"

            if asr_text:
                raw_transcript = asr_text.strip()
            else:
                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                has_any_key = bool(
                    getattr(settings, "SARVAM_API_KEY", None)
                    or getattr(settings, "GROQ_API_KEY", None)
                    or hf_url
                )
                reply = (
                    RETRY_MESSAGE_HI
                    if has_any_key
                    else "Cloud ASR key uplabdh nahi hai. Kripya browser mic ya typing ka upyog karein."
                )
                return VoiceParseResponse(
                    normalized_transcript="",
                    latency_ms=latency_ms,
                    engine_mode="offline_fallback",
                    deltas=[],
                    tts_reply_hi=format_shopkeeper_tts_reply(reply),
                )

        # Step 2: Canonicalize -> Parse -> Unit/FEFO Engine (C2 Zero-LLM-Arithmetic)
        try:
            canon = canonicalize_hinglish(raw_transcript)
            effective_input = canon.canonical_text or raw_transcript
            offline_res = parser.parse_command(
                transcript=effective_input,
                mode=req.mode,
                cart_snapshot=req.cart_snapshot,
            )
            latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
            tts_reply = (
                format_shopkeeper_tts_reply(offline_res.tts_reply_hi)
                if offline_res.tts_reply_hi
                else None
            )

            return VoiceParseResponse(
                normalized_transcript=offline_res.normalized_transcript,
                latency_ms=latency_ms,
                engine_mode=engine_mode,
                deltas=offline_res.deltas,
                clarification=offline_res.clarification,
                salt_substitute=offline_res.salt_substitute,
                customer_name=offline_res.customer_name,
                payment_mode=offline_res.payment_mode,
                tts_reply_hi=tts_reply,
            )
        except Exception as exc:
            logger.error(f"Error in voice parse: {exc}")
            latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
            return VoiceParseResponse(
                normalized_transcript=raw_transcript,
                latency_ms=latency_ms,
                engine_mode="offline_fallback",
                deltas=[],
                tts_reply_hi="Kripya dobara bolein.",
            )

    async def generate_tts(self, req: VoiceTtsRequest) -> VoiceTtsResponse:
        """
        Generates spoken audio response.
        Formats crisp Hinglish shopkeeper confirmations (<= 14 words).
        If SARVAM_API_KEY is present, calls Sarvam Bulbul TTS (pace 1.05x);
        otherwise sets fallback_browser_tts=True so the client uses Web Speech API.
        """
        spoken_text = format_shopkeeper_tts_reply(req.text)
        if not getattr(settings, "SARVAM_API_KEY", None):
            return VoiceTtsResponse(
                audio_b64=OFFLINE_DUMMY_WAV_B64,
                mime_type="audio/wav",
                fallback_browser_tts=True,
            )

        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                headers = {
                    "api-subscription-key": settings.SARVAM_API_KEY,
                    "Content-Type": "application/json",
                }
                payload = {
                    "inputs": [spoken_text],
                    "target_language_code": req.language,
                    "speaker": "bulbul:v1",
                    "model": "bulbul:v1",
                    "pace": 1.05,
                }
                resp = await client.post(
                    "https://api.sarvam.ai/text-to-speech",
                    headers=headers,
                    json=payload,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    audios = data.get("audios", [])
                    if audios:
                        return VoiceTtsResponse(
                            audio_b64=audios[0],
                            mime_type="audio/wav",
                            fallback_browser_tts=False,
                        )
                logger.warning(f"Sarvam TTS failed HTTP {resp.status_code}: {resp.text}")
        except Exception as exc:
            logger.warning(f"Sarvam TTS exception: {exc}")

        return VoiceTtsResponse(
            audio_b64=OFFLINE_DUMMY_WAV_B64,
            mime_type="audio/wav",
            fallback_browser_tts=True,
        )

    async def synthesize_tts(self, req: VoiceTtsRequest) -> VoiceTtsResponse:
        """Alias for `generate_tts`."""
        return await self.generate_tts(req)

    async def reprice_line_for_store(
        self,
        req: VoiceRepriceRequest,
        store_id: Optional[str] = None,
        db: Optional[aiosqlite.Connection] = None,
    ) -> Optional[VoiceRepriceResponse]:
        """Re-prices a cart line deterministically, falling back to store SQLite catalog for custom SKUs."""
        canonical_res = self.reprice_line(req)
        if canonical_res is not None:
            return canonical_res

        catalog = self.catalog
        if db is not None and store_id:
            try:
                catalog = (await CatalogService(db).get_skus(store_id=store_id)).items
            except Exception:
                catalog = self.catalog
        sku = next((s for s in catalog if s.sku_id == req.sku_id), None)
        if sku is None:
            return None

        pricing = normalize_bulk_to_loose(
            sku=sku,
            qty_input=req.qty,
            unit_input=req.unit,
        )
        return VoiceRepriceResponse(
            sku_id=sku.sku_id,
            qty_input=req.qty,
            unit_input=req.unit,
            qty_base=float(pricing["qty_base"]),
            base_unit=str(pricing["base_unit"]),
            unit_price_paise=int(pricing["unit_price_paise"]),
            line_total_paise=int(pricing["line_total_paise"]),
        )

    def reprice_line(self, req: VoiceRepriceRequest) -> Optional[VoiceRepriceResponse]:
        """
        Deterministically re-prices a merged cart line on the server using unit_fefo_engine.
        """
        sku = next((s for s in self.catalog if s.sku_id == req.sku_id), None)
        if sku is None:
            return None

        pricing = normalize_bulk_to_loose(
            sku=sku,
            qty_input=req.qty,
            unit_input=req.unit,
        )
        return VoiceRepriceResponse(
            sku_id=sku.sku_id,
            qty_input=req.qty,
            unit_input=req.unit,
            qty_base=float(pricing["qty_base"]),
            base_unit=pricing["base_unit"],
            unit_price_paise=int(pricing["unit_price_paise"]),
            line_total_paise=int(pricing["line_total_paise"]),
        )


voice_ai_service = VoiceAiService()
