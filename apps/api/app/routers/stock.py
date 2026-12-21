"""
VyaparVoice v2.0 - Hybrid Stock Intake and OCR Router.
Contract Version: v1.0 (Endpoints E9, E10).
"""

import logging
from fastapi import APIRouter, BackgroundTasks, Depends

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.services.alias_service import enrich_missing_sku_aliases
from apps.api.app.services.bill_template_store import upsert_template
from apps.api.app.services.ocr_service import (
    OcrBillDraft,
    OcrParseRequest,
    ocr_service,
)
from apps.api.app.services.ledger_service import (
    LedgerService,
    StockIntakeCommitRequest,
    StockIntakeResponse,
)

router = APIRouter(prefix="/api/v1/stock", tags=["stock"])
logger = logging.getLogger("vyaparvoice_api.stock")


@router.post(
    "/ocr/parse",
    response_model=OcrBillDraft,
    summary="E9: Parse distributor bill OCR with hybrid Gemini/HF providers or offline fallback",
)
async def parse_stock_ocr(
    req: OcrParseRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> OcrBillDraft:
    """
    Contract E9: POST /api/v1/stock/ocr/parse
    Parses distributor invoice with hybrid OCR providers, 3-way GST reconciliation,
    template memory, and visible offline_fallback for demo bill INV-8821.
    Supports deterministic Hinglish live voice correction on quantities.
    """
    return await ocr_service.parse_bill(req, db=db, shop_id=current_shop.id)


@router.post(
    "/intake/commit",
    response_model=StockIntakeResponse,
    summary="E10: Atomically commit stock intake to DB and SHA-256 ledger",
)
async def commit_stock_intake(
    req: StockIntakeCommitRequest,
    background_tasks: BackgroundTasks,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> StockIntakeResponse:
    """
    Contract E10: POST /api/v1/stock/intake/commit
    Atomically adds ocr, voice, barcode, or manual stock in base units to DB,
    updates sku_batches, appends a hash-chained ledger event, and returns radar_refreshed=True.
    """
    service = LedgerService(db)
    response = await service.commit_stock_intake(
        req,
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )
    if req.source == "ocr" and req.distributor_name:
        has_pack_col = any(
            bool(it.get("pack_unit") or it.get("pack"))
            for it in req.items
            if isinstance(it, dict)
        )
        try:
            await upsert_template(
                db,
                distributor_name=req.distributor_name,
                mode=req.mode,
                tax_mode=req.tax_mode or "exclusive",
                has_pack_col=has_pack_col,
                column_schema=[],
                shop_id=current_shop.id,
            )
        except Exception as exc:
            logger.warning("Post-commit template upsert failed for %s: %s", req.distributor_name, exc)
    if req.source == "ocr" and response.updated_sku_ids:
        background_tasks.add_task(
            enrich_missing_sku_aliases,
            settings.SQLITE_DB_PATH,
            current_shop.id,
            list(response.updated_sku_ids),
            shop_id=current_shop.id,
        )
    return response
