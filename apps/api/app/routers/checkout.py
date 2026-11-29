"""
VyaparVoice v2.0 - Checkout and Ledger Transaction Router.
Contract Version: v1.0 (Endpoint E8).
"""

from typing import Optional
import aiosqlite
from fastapi import APIRouter, Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from apps.api.app.core.database import get_db
from apps.api.app.services.auth_service import verify_session_token, DEFAULT_STORE_ID
from apps.api.app.services.ledger_service import (
    LedgerService,
    CheckoutCommitRequest,
    CheckoutReceiptResponse,
)

router = APIRouter(prefix="/api/v1/checkout", tags=["checkout"])
security = HTTPBearer(auto_error=False)


async def get_checkout_store_id(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> str:
    """Extracts store_id from bearer session token if present; defaults to STORE-001."""
    if credentials and credentials.credentials:
        try:
            payload = verify_session_token(credentials.credentials)
            return payload.get("store_id") or payload.get("sub") or DEFAULT_STORE_ID
        except Exception:
            pass
    return DEFAULT_STORE_ID


@router.post(
    "/commit",
    response_model=CheckoutReceiptResponse,
    summary="E8: Commit POS checkout transaction to SQLite WAL and SHA-256 ledger",
)
async def commit_checkout(
    req: CheckoutCommitRequest,
    store_id: str = Depends(get_checkout_store_id),
    db: aiosqlite.Connection = Depends(get_db),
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
    return await service.commit_checkout(req, store_id=store_id)
