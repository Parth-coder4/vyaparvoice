"""
VyaparVoice v2.0 - Voice AI Router.
Contract Version: v1.0 (Endpoints E6 & E7).
"""

from fastapi import APIRouter
from apps.api.app.mocks.voice_ocr_stubs import (
    VoiceParseRequest,
    VoiceParseResponse,
    VoiceTtsRequest,
    VoiceTtsResponse,
)
from apps.api.app.services.voice_ai_service import voice_ai_service

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


@router.post(
    "/parse",
    response_model=VoiceParseResponse,
    summary="E6: Parse multilingual Hinglish speech transcript or audio",
)
async def parse_voice(req: VoiceParseRequest) -> VoiceParseResponse:
    """
    Contract E6: POST /api/v1/voice/parse
    Parses speech transcripts, Indian fractions, loose units, mid-sentence corrections,
    and Khata udhaar commands with sub-150ms deterministic local edge execution.
    """
    return await voice_ai_service.parse_voice(req)


@router.post(
    "/tts",
    response_model=VoiceTtsResponse,
    summary="E7: Synthesize Hindi spoken audio reply or trigger browser TTS fallback",
)
async def voice_tts(req: VoiceTtsRequest) -> VoiceTtsResponse:
    """
    Contract E7: POST /api/v1/voice/tts
    Synthesizes spoken audio using Sarvam Bulbul when available,
    or returns fallback_browser_tts=True for offline Web Speech API execution.
    """
    return await voice_ai_service.generate_tts(req)
