"""
VyaparVoice v2.0 - Multilingual Voice AI Service.
Contract Version: v1.0 (FEAT-1, R1, NFR1, NFR4, C2, C4).

Constraints & Capabilities:
1. Zero LLM Arithmetic (C2):
   External models (Groq whisper-large-v3-turbo and Gemini 2.5 Flash) are used ONLY
   for ASR and slot extraction. All numeric prices, conversions, FEFO batch picks,
   and totals execute deterministically via unit_fefo_engine.
2. Offline Graceful Degradation (NFR4, Q12):
   When GROQ_API_KEY, GEMINI_API_KEY, or SARVAM_API_KEY are absent OR if network fails,
   gracefully flags engine_mode="offline_fallback" or fallback_browser_tts=True,
   delegating to SPIKE-1's HinglishParser with zero silent errors.
3. Indian Domain Vocabulary Prompts:
   Includes specialized retail context (Kirana fractions, Medical Schedule H/salt names,
   Electrical ratings/wire coils) in Whisper prompts.
"""

import base64
import logging
import time
from typing import Optional, List, Dict, Any, Tuple
import aiosqlite
import httpx

from apps.api.app.core.config import settings
from apps.api.app.services.catalog_service import CatalogService, SkuItem
from apps.api.app.mocks.voice_ocr_stubs import (
    StoreMode,
    VoiceParseRequest,
    VoiceParseResponse,
    VoiceTtsRequest,
    VoiceTtsResponse,
    VoiceRepriceRequest,
    VoiceRepriceResponse,
)
from apps.api.app.services.catalog_service import SkuItem
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.services.phonetic_matcher import CANONICAL_SKUS
from apps.api.app.services.unit_fefo_engine import (
    normalize_bulk_to_loose,
    pick_fefo_batch,
    find_salt_substitute,
    evaluate_2pc_clarification,
)

logger = logging.getLogger("vyaparvoice_voice_ai")

# 1-second silent WAV base64 placeholder for offline fallback
OFFLINE_DUMMY_WAV_B64 = "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="

# Domain vocabulary prompts for Groq Whisper ASR
STORE_VOCAB_PROMPTS = {
    "kirana": (
        "VyaparVoice Kirana: nariyal tel 20 wala pack, Madhur chini loose, paav chini, "
        "aadha kilo, aashirvaad atta 5kg, sarso tel 1L peti, Parle-G 80g peti, "
        "Tata namak, Red Label chai, Maggi 14 rupaye, Raju Sharma ke khate mein, udhaar, cash, UPI."
    ),
    "medical": (
        "VyaparVoice Medical: Augmentin 625 Duo, Schedule H, batch AUG-2409, 4 goli, 10 tabs strip, "
        "Dolo 650 OTC, Calpol 650 salt Paracetamol 650mg, Azithral 500, Amoxicillin 250 DT, "
        "Combiflam, Pan 40, Cetirizine 10mg."
    ),
    "electrical": (
        "VyaparVoice Electrical: Finolex 2.5mm FR Wire, 15m cut, 90m coil, 24 month warranty, "
        "Havells MCB single pole, 16 Amp Solah, 32 Amp Battis, Philips 9W LED bulb, "
        "Anchor Roma 6A switch, Anchor 16A socket."
    ),
}


_AUDIO_MIME_MAP: Dict[str, Tuple[str, str]] = {
    "audio/webm": ("audio.webm", "audio/webm"),
    "video/webm": ("audio.webm", "audio/webm"),
    "audio/mp4": ("audio.mp4", "audio/mp4"),
    "video/mp4": ("audio.mp4", "audio/mp4"),
    "audio/m4a": ("audio.m4a", "audio/mp4"),
    "audio/x-m4a": ("audio.m4a", "audio/mp4"),
    "audio/mp4a-latm": ("audio.m4a", "audio/mp4"),
    "audio/aac": ("audio.aac", "audio/aac"),
    "audio/ogg": ("audio.ogg", "audio/ogg"),
    "audio/mpeg": ("audio.mp3", "audio/mpeg"),
    "audio/mpga": ("audio.mpga", "audio/mpeg"),
    "audio/flac": ("audio.flac", "audio/flac"),
    "audio/wav": ("audio.wav", "audio/wav"),
    "audio/x-wav": ("audio.wav", "audio/wav"),
}


class VoiceAiService:
    """
    Voice AI orchestration service. Dispatches between Groq/Gemini cloud pipeline
    and deterministic offline edge parser based on key presence and network status.
    """

    def __init__(self, catalog: Optional[List[SkuItem]] = None):
        self.catalog = catalog or CANONICAL_SKUS
        self.offline_parser = HinglishParser(self.catalog)

    @staticmethod
    def _resolve_audio_file_meta(mime: Optional[str]) -> Tuple[str, str]:
        """Map browser MediaRecorder MIME types (with optional codec params) to filename and content-type."""
        base_mime = (mime or "").split(";", 1)[0].strip().lower()
        return _AUDIO_MIME_MAP.get(base_mime, ("audio.wav", "audio/wav"))

    @staticmethod
    def _decode_audio_b64(audio_b64: str, mime: Optional[str] = None) -> Tuple[bytes, Optional[str]]:
        """Strip optional data URI prefix, infer MIME if omitted, and decode base64 audio bytes."""
        raw = audio_b64.strip()
        resolved_mime = mime
        if raw.lower().startswith("data:") and "," in raw:
            header, raw = raw.split(",", 1)
            raw = raw.strip()
            if not resolved_mime:
                uri_mime = header[5:].split(";base64", 1)[0].strip()
                if uri_mime:
                    resolved_mime = uri_mime
        if not raw:
            raise ValueError("Empty base64 audio payload")
        return base64.b64decode(raw), resolved_mime

    @staticmethod
    def _normalize_whisper_language(language: Optional[str]) -> str:
        """Normalize BCP-47 tags like 'hi-IN'/'en-IN' to ISO-639-1 codes expected by Whisper."""
        if not language:
            return "hi"
        base = language.split("-", 1)[0].strip().lower()
        if len(base) == 2 and base.isalpha():
            return base
        return "hi"

    async def _transcribe_audio_groq(
        self,
        audio_b64: str,
        mode: StoreMode,
        mime: Optional[str] = None,
        language: Optional[str] = None,
    ) -> Optional[str]:
        """Calls Groq whisper-large-v3-turbo with Store Mode vocab prompt."""
        if not settings.GROQ_API_KEY:
            return None

        prompt = STORE_VOCAB_PROMPTS.get(mode, STORE_VOCAB_PROMPTS["kirana"])
        try:
            audio_bytes, resolved_mime = self._decode_audio_b64(audio_b64, mime)
            if not audio_bytes:
                return None
            filename, content_type = self._resolve_audio_file_meta(resolved_mime)
            whisper_lang = self._normalize_whisper_language(language)
            async with httpx.AsyncClient(timeout=15.0) as client:
                files = {"file": (filename, audio_bytes, content_type)}
                data = {
                    "model": "whisper-large-v3-turbo",
                    "prompt": prompt,
                    "language": whisper_lang,
                    "response_format": "json",
                }
                headers = {"Authorization": f"Bearer {settings.GROQ_API_KEY}"}
                resp = await client.post(
                    "https://api.groq.com/openai/v1/audio/transcriptions",
                    headers=headers,
                    files=files,
                    data=data,
                )
                if resp.status_code == 200:
                    text = (resp.json().get("text") or "").strip()
                    return text or None
                logger.warning(f"Groq Whisper returned HTTP {resp.status_code}: {resp.text}")
        except Exception as e:
            logger.warning(f"Groq Whisper transcription failed: {e}")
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
        req: VoiceParseRequest,
        store_id: Optional[str] = None,
        db: Optional[aiosqlite.Connection] = None,
    ) -> VoiceParseResponse:
        """
        Parses voice input into structured deltas, clarifications, or substitutes.
        Gracefully defaults to offline_fallback parser when external keys are absent.
        """
        t0 = time.perf_counter()
        raw_transcript = (req.transcript or "").strip()
        used_cloud_asr = False

        # Step 1: If audio_b64 is passed, attempt cloud ASR if GROQ_API_KEY is present
        if req.audio_b64 and not raw_transcript:
            asr_text = await self._transcribe_audio_groq(
                req.audio_b64,
                req.mode,
                mime=req.audio_mime,
                language=req.language,
            )
            asr_clean = asr_text.strip() if asr_text else ""
            if asr_clean:
                raw_transcript = asr_clean
                used_cloud_asr = True
            else:
                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                reply = (
                    "Cloud ASR key uplabdh nahi hai. Kripya browser mic ya typing ka upyog karein."
                    if not settings.GROQ_API_KEY
                    else "Awaaz samajh nahi aayi ya audio transcribe nahi ho saka. Kripya dobara bolein ya type karein."
                )
                return VoiceParseResponse(
                    normalized_transcript="",
                    latency_ms=latency_ms,
                    engine_mode="offline_fallback",
                    deltas=[],
                    tts_reply_hi=reply,
                )

        # Step 2: Run deterministic parser against store-scoped inventory
        # Always run deterministic parser for C2 Zero-LLM-Arithmetic compliance!
        try:
            parser = await self._load_store_parser(store_id, db)
            offline_res = parser.parse_command(
                transcript=raw_transcript,
                mode=req.mode,
                cart_snapshot=req.cart_snapshot,
            )
            engine_mode = "cloud" if used_cloud_asr else "offline_fallback"
            latency_ms = max(1, int((time.perf_counter() - t0) * 1000))

            return VoiceParseResponse(
                normalized_transcript=offline_res.normalized_transcript,
                latency_ms=latency_ms,
                engine_mode=engine_mode,
                deltas=offline_res.deltas,
                clarification=offline_res.clarification,
                salt_substitute=offline_res.salt_substitute,
                customer_name=offline_res.customer_name,
                payment_mode=offline_res.payment_mode,
                tts_reply_hi=offline_res.tts_reply_hi,
            )
        except Exception as e:
            logger.error(f"Error in voice parse: {e}")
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
        If SARVAM_API_KEY is present, calls Sarvam Bulbul TTS;
        otherwise sets fallback_browser_tts=True so the client uses Web Speech API.
        """
        if not settings.SARVAM_API_KEY:
            # Clean offline fallback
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
                    "inputs": [req.text],
                    "target_language_code": req.language,
                    "speaker": "bulbul:v1",
                    "model": "bulbul:v1",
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
        except Exception as e:
            logger.warning(f"Sarvam TTS exception: {e}")

        # Fallback to browser TTS on failure
        return VoiceTtsResponse(
            audio_b64=OFFLINE_DUMMY_WAV_B64,
            mime_type="audio/wav",
            fallback_browser_tts=True,
        )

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
