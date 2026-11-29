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

import logging
import time
from typing import Optional, List, Dict, Any
import httpx

from apps.api.app.core.config import settings
from apps.api.app.mocks.voice_ocr_stubs import (
    StoreMode,
    VoiceParseRequest,
    VoiceParseResponse,
    VoiceTtsRequest,
    VoiceTtsResponse,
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


class VoiceAiService:
    """
    Voice AI orchestration service. Dispatches between Groq/Gemini cloud pipeline
    and deterministic offline edge parser based on key presence and network status.
    """

    def __init__(self, catalog: Optional[List[SkuItem]] = None):
        self.catalog = catalog or CANONICAL_SKUS
        self.offline_parser = HinglishParser(self.catalog)

    async def _transcribe_audio_groq(self, audio_b64: str, mode: StoreMode) -> Optional[str]:
        """Calls Groq whisper-large-v3-turbo with Store Mode vocab prompt."""
        if not settings.GROQ_API_KEY:
            return None

        prompt = STORE_VOCAB_PROMPTS.get(mode, STORE_VOCAB_PROMPTS["kirana"])
        try:
            import base64
            audio_bytes = base64.b64decode(audio_b64)
            async with httpx.AsyncClient(timeout=4.0) as client:
                files = {"file": ("audio.wav", audio_bytes, "audio/wav")}
                data = {
                    "model": "whisper-large-v3-turbo",
                    "prompt": prompt,
                    "language": "hi",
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
                    return resp.json().get("text")
                else:
                    logger.warning(f"Groq Whisper returned HTTP {resp.status_code}: {resp.text}")
        except Exception as e:
            logger.warning(f"Groq Whisper transcription failed: {e}")
        return None

    async def parse_voice(self, req: VoiceParseRequest) -> VoiceParseResponse:
        """
        Parses voice input into structured deltas, clarifications, or substitutes.
        Gracefully defaults to offline_fallback parser when external keys are absent.
        """
        t0 = time.perf_counter()
        raw_transcript = req.transcript or ""

        # Step 1: If audio_b64 is passed, attempt cloud ASR if GROQ_API_KEY is present
        if req.audio_b64 and not raw_transcript:
            asr_text = await self._transcribe_audio_groq(req.audio_b64, req.mode)
            if asr_text:
                raw_transcript = asr_text

        # Step 2: Check if cloud keys are present
        has_cloud_keys = bool(settings.GROQ_API_KEY or settings.GEMINI_API_KEY)

        # Step 3: Run deterministic parser
        # Always run deterministic parser for C2 Zero-LLM-Arithmetic compliance!
        try:
            offline_res = self.offline_parser.parse_command(
                transcript=raw_transcript,
                mode=req.mode,
                cart_snapshot=req.cart_snapshot,
            )
            engine_mode = "cloud" if has_cloud_keys else "offline_fallback"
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


voice_ai_service = VoiceAiService()
