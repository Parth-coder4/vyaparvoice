import aiosqlite
from fastapi import APIRouter, Depends

from apps.api.app.core.clock import Clock
from apps.api.app.core.database import get_db
from apps.api.app.core.errors import VyaparAppException
from apps.api.app.core.security import get_current_store_id
from apps.api.app.models.sync import OutboxRetryResponse, OutboxStatusResponse
from apps.api.app.workers.outbox_worker import outbox_worker

router = APIRouter(prefix="/api/v1/sync", tags=["sync"])


@router.get("/outbox/status", response_model=OutboxStatusResponse)
async def get_outbox_status(
    store_id: str = Depends(get_current_store_id),
) -> OutboxStatusResponse:
    """Endpoint E16: GET /api/v1/sync/outbox/status. Returns store-scoped outbox counts and sync_enabled."""
    counts = await outbox_worker.get_status_counts(store_id=store_id)
    return OutboxStatusResponse(**counts)


@router.post("/outbox/retry-failed", response_model=OutboxRetryResponse)
async def retry_all_failed_outbox(
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> OutboxRetryResponse:
    """Resets all failed outbox events for the authenticated store back to pending."""
    now_iso = Clock.now_iso()
    cur = await db.execute(
        """
        UPDATE sync_outbox
        SET status = 'pending',
            attempts = 0,
            next_attempt_at = NULL,
            claimed_at = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE status = 'failed'
          AND event_id IN (
              SELECT event_id FROM ledger_events WHERE store_id = ?
          )
        """,
        (now_iso, store_id),
    )
    await db.commit()
    return OutboxRetryResponse(reset_count=cur.rowcount, status="pending")


@router.post("/outbox/{event_id}/retry", response_model=OutboxRetryResponse)
async def retry_outbox_event(
    event_id: str,
    store_id: str = Depends(get_current_store_id),
    db: aiosqlite.Connection = Depends(get_db),
) -> OutboxRetryResponse:
    """Resets a single failed outbox event for the authenticated store back to pending."""
    now_iso = Clock.now_iso()
    cur = await db.execute(
        """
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
              SELECT event_id FROM ledger_events WHERE store_id = ?
          )
        """,
        (now_iso, event_id, store_id),
    )
    await db.commit()
    if cur.rowcount == 0:
        raise VyaparAppException(
            code="OUTBOX_EVENT_NOT_FOUND",
            status_code=404,
            message=f"No failed outbox event '{event_id}' found for store '{store_id}'",
        )
    return OutboxRetryResponse(reset_count=cur.rowcount, event_id=event_id, status="pending")
