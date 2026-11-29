from fastapi import APIRouter
from apps.api.app.models.sync import OutboxStatusResponse
from apps.api.app.workers.outbox_worker import outbox_worker

router = APIRouter(prefix="/api/v1/sync", tags=["sync"])


@router.get("/outbox/status", response_model=OutboxStatusResponse)
async def get_outbox_status() -> OutboxStatusResponse:
    """Endpoint E16: GET /api/v1/sync/outbox/status. Returns current counts of pending, synced, and failed sync records."""
    counts = await outbox_worker.get_status_counts()
    return OutboxStatusResponse(**counts)
