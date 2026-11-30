"""
VyaparVoice v2.0 - Voice AI Router.
Contract Version: v1.0 (Endpoints E6 & E7).
"""

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException
from apps.api.app.core.database import get_db
from apps.api.app.core.security import get_current_store_id
from apps.api.app.mocks.voice_ocr_stubs import (
    VoiceParseRequest,
    VoiceParseResponse,
    VoiceTtsRequest,
    VoiceTtsResponse,
    VoiceRepriceRequest,
    VoiceRepriceResponse,
)
from apps.api.app.services.voice_ai_service import voice_ai_service

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


@router.post(
    "/parse",
    response_model=VoiceParseResponse,
    summary="E6: Parse multilingual Hinglish speech transcript or audio",
)
async def parse_voice(
    req: VoiceParseRequest,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> VoiceParseResponse:
    """
    Contract E6: POST /api/v1/voice/parse
    Parses speech transcripts, Indian fractions, loose units, mid-sentence corrections,
    and Khata udhaar commands with sub-150ms deterministic local edge execution.
    """
    return await voice_ai_service.parse_voice(req, store_id=store_id, db=db)


@router.post(
    "/tts",
    response_model=VoiceTtsResponse,
    summary="E7: Synthesize Hindi spoken audio reply or trigger browser TTS fallback",
)
async def voice_tts(
    req: VoiceTtsRequest,
    store_id: str = Depends(get_current_store_id),
) -> VoiceTtsResponse:
    """
    Contract E7: POST /api/v1/voice/tts
    Synthesizes spoken audio using Sarvam Bulbul when available,
    or returns fallback_browser_tts=True for offline Web Speech API execution.
    """
    return await voice_ai_service.generate_tts(req)


@router.post(
    "/reprice",
    response_model=VoiceRepriceResponse,
    summary="Re-price a merged cart line deterministically on the server",
)
async def reprice_voice_line(
    req: VoiceRepriceRequest,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> VoiceRepriceResponse:
    """
    Deterministically re-prices an existing cart line after an increment/merge
    so the client never multiplies a potentially stale unit price locally.
    """
    result = await voice_ai_service.reprice_line_for_store(req, store_id=store_id, db=db)
    if result is None:
        raise HTTPException(status_code=404, detail=f"SKU {req.sku_id} not found")
    return result
