from fastapi import APIRouter, Depends

from apps.api.app.core.clock import Clock
from apps.api.app.core.database import get_db
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.core.security import CurrentShop, get_current_shop
from apps.api.app.models.sync import OutboxRetryResponse, OutboxStatusResponse
from apps.api.app.services.catalog_service import _tenant_where_clause
from apps.api.app.workers.outbox_worker import outbox_worker

router = APIRouter(prefix="/api/v1/sync", tags=["sync"])


@router.get("/outbox/status", response_model=OutboxStatusResponse)
async def get_outbox_status(
    current_shop: CurrentShop = Depends(get_current_shop),
) -> OutboxStatusResponse:
    """Endpoint E16: GET /api/v1/sync/outbox/status. Returns shop-scoped outbox counts and sync_enabled."""
    counts = await outbox_worker.get_status_counts(
        store_id=current_shop.id,
        shop_id=current_shop.id,
    )
    return OutboxStatusResponse(**counts)


@router.post("/outbox/retry-failed", response_model=OutboxRetryResponse)
async def retry_all_failed_outbox(
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> OutboxRetryResponse:
    """Resets all failed outbox events for the authenticated shop back to pending."""
    now_iso = Clock.now_iso()
    tenant_sql, tenant_params = _tenant_where_clause(current_shop.id)
    cur = await db.execute(
        f"""
        UPDATE sync_outbox
        SET status = 'pending',
            attempts = 0,
            next_attempt_at = NULL,
            claimed_at = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE status = 'failed'
          AND event_id IN (
              SELECT event_id FROM ledger_events WHERE {tenant_sql}
          )
        """,
        [now_iso, *tenant_params],
    )
    await db.commit()
    return OutboxRetryResponse(reset_count=cur.rowcount, status="pending")


@router.post("/outbox/{event_id}/retry", response_model=OutboxRetryResponse)
async def retry_outbox_event(
    event_id: str,
    current_shop: CurrentShop = Depends(get_current_shop),
    db=Depends(get_db),
) -> OutboxRetryResponse:
    """Resets a single failed outbox event for the authenticated shop back to pending."""
    now_iso = Clock.now_iso()
    tenant_sql, tenant_params = _tenant_where_clause(current_shop.id)
    cur = await db.execute(
        f"""
        UPDATE sync_outbox
        SET status = 'pending',
            attempts = 0,
            next_attempt_at = NULL,
            claimed_at = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE status = 'failed'
          AND event_id = ?
          AND event_id IN (
              SELECT event_id FROM ledger_events WHERE {tenant_sql}
          )
        """,
        [now_iso, event_id, *tenant_params],
    )
    await db.commit()
    if cur.rowcount == 0:
        raise VyaparAppException(
            code="OUTBOX_EVENT_NOT_FOUND",
            status_code=404,
            message=f"No failed outbox event '{event_id}' found for shop '{current_shop.id}'",
        )
    return OutboxRetryResponse(reset_count=cur.rowcount, event_id=event_id, status="pending")
