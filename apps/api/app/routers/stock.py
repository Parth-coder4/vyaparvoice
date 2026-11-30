"""
VyaparVoice v2.0 - Hybrid Stock Intake and OCR Router.
Contract Version: v1.0 (Endpoints E9, E10).
"""

from typing import Optional
import aiosqlite
from fastapi import APIRouter, Depends

from apps.api.app.core.database import get_db
from apps.api.app.core.security import get_current_store_id
from apps.api.app.mocks.voice_ocr_stubs import OcrParseRequest, OcrBillDraft
from apps.api.app.services.ocr_service import ocr_service
from apps.api.app.services.ledger_service import (
    LedgerService,
    StockIntakeCommitRequest,
    StockIntakeResponse,
)

router = APIRouter(prefix="/api/v1/stock", tags=["stock"])


@router.post(
    "/ocr/parse",
    response_model=OcrBillDraft,
    summary="E9: Parse distributor bill OCR with Gemini 2.5 Flash Vision or offline fallback",
)
async def parse_stock_ocr(
    req: OcrParseRequest,
    store_id: str = Depends(get_current_store_id),
) -> OcrBillDraft:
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
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> StockIntakeResponse:
    """
    Contract E10: POST /api/v1/stock/intake/commit
    Atomically adds ocr, voice, barcode, or manual stock in base units to SQLite WAL,
    updates sku_batches, appends a hash-chained ledger event, and returns radar_refreshed=True.
    """
    service = LedgerService(db)
    return await service.commit_stock_intake(req, store_id=store_id)
