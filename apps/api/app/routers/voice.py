"""
VyaparVoice v2.0 - Voice AI Router.
Contract Version: v1.0 (Endpoints E6 & E7).
"""

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.mocks.voice_ocr_stubs import (
    VoiceTtsRequest,
    VoiceTtsResponse,
    VoiceRepriceRequest,
    VoiceRepriceResponse,
)
from apps.api.app.services.voice_ai_service import (
    GroqQuotaExceededError,
    VoiceParseRequest,
    VoiceParseResponse,
    voice_ai_service,
)

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


@router.post(
    "/parse",
    response_model=VoiceParseResponse,
    summary="E6: Parse multilingual Hinglish speech transcript or audio",
)
async def parse_voice(
    req: VoiceParseRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
):
    """
    Contract E6: POST /api/v1/voice/parse
    Parses speech transcripts, Indian fractions, loose units, mid-sentence corrections,
    and Khata udhaar commands with sub-150ms deterministic local edge execution.
    """
    try:
        return await voice_ai_service.parse_voice(req, store_id=current_shop.id, db=db)
    except GroqQuotaExceededError as exc:
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(exc.retry_after)},
            content={
                "error": "GROQ_QUOTA_EXCEEDED",
                "retry_after": exc.retry_after,
            },
        )


@router.post(
    "/tts",
    response_model=VoiceTtsResponse,
    summary="E7: Synthesize Hindi spoken audio reply or trigger browser TTS fallback",
)
async def voice_tts(
    req: VoiceTtsRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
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
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> VoiceRepriceResponse:
    """
    Deterministically re-prices an existing cart line after an increment/merge
    so the client never multiplies a potentially stale unit price locally.
    """
    result = await voice_ai_service.reprice_line_for_store(req, store_id=current_shop.id, db=db)
    if result is None:
        raise HTTPException(status_code=404, detail=f"SKU {req.sku_id} not found")
    return result
