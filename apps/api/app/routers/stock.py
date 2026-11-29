"""
VyaparVoice v2.0 - Hybrid Stock Intake and OCR Router.
Contract Version: v1.0 (Endpoints E9, E10).
"""

from typing import Optional
import aiosqlite
from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.app.core.database import get_db
from apps.api.app.services.auth_service import verify_session_token, DEFAULT_STORE_ID
from apps.api.app.mocks.voice_ocr_stubs import OcrParseRequest, OcrBillDraft
from apps.api.app.services.ocr_service import ocr_service
from apps.api.app.services.ledger_service import (
    LedgerService,
    StockIntakeCommitRequest,
    StockIntakeResponse,
)

router = APIRouter(prefix="/api/v1/stock", tags=["stock"])
security = HTTPBearer(auto_error=False)


async def get_stock_store_id(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> str:
    """Extracts store_id from bearer token; defaults to STORE-001."""
    if credentials and credentials.credentials:
        try:
            payload = verify_session_token(credentials.credentials)
            return payload.get("store_id") or payload.get("sub") or DEFAULT_STORE_ID
        except Exception:
            pass
    return DEFAULT_STORE_ID


@router.post(
    "/ocr/parse",
    response_model=OcrBillDraft,
    summary="E9: Parse distributor bill OCR with Gemini 2.5 Flash Vision or offline fallback",
)
async def parse_stock_ocr(req: OcrParseRequest) -> OcrBillDraft:
    """
    Contract E9: POST /api/v1/stock/ocr/parse
    Parses distributor invoice with visible offline_fallback for demo bill INV-8821.
    Supports deterministic Hinglish live voice correction on quantities.
    """
    return await ocr_service.parse_bill(req)


@router.post(
    "/intake/commit",
    response_model=StockIntakeResponse,
    summary="E10: Atomically commit stock intake to SQLite WAL and SHA-256 ledger",
)
async def commit_stock_intake(
    req: StockIntakeCommitRequest,
    store_id: str = Depends(get_stock_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> StockIntakeResponse:
    """
    Contract E10: POST /api/v1/stock/intake/commit
    Atomically adds ocr, voice, barcode, or manual stock in base units to SQLite WAL,
    updates sku_batches, appends a hash-chained ledger event, and returns radar_refreshed=True.
    """
    service = LedgerService(db)
    return await service.commit_stock_intake(req, store_id=store_id)
