"""
VyaparVoice v2.0 - Checkout and Ledger Transaction Router.
Contract Version: v1.0 (Endpoint E8).
"""

from fastapi import APIRouter, Depends

from apps.api.app.core.database import get_db
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.services.ledger_service import (
    LedgerService,
    CheckoutCommitRequest,
    CheckoutReceiptResponse,
)

router = APIRouter(prefix="/api/v1/checkout", tags=["checkout"])


@router.post(
    "/commit",
    response_model=CheckoutReceiptResponse,
    summary="E8: Commit POS checkout transaction to DB and SHA-256 ledger",
)
async def commit_checkout(
    req: CheckoutCommitRequest,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> CheckoutReceiptResponse:
    """
    Contract E8: POST /api/v1/checkout/commit
    Executes atomic POS checkout transaction:
    - Deducts stock from skus and sku_batches (FEFO).
    - Reconciles customer Udhaar balance on khata_customers.
    - Appends cryptographic event to ledger_events with SHA-256 hash chaining.
    - Queues sync_outbox row for offline cloud syncing.
    - Generates and saves printable receipt with serrated thermal metadata.
    """
    service = LedgerService(db)
    return await service.commit_checkout(
        req,
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )
