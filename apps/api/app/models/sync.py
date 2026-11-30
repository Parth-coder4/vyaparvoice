from pydantic import BaseModel, Field
from typing import Optional


class EmptyRequest(BaseModel):
    """Empty payload representation for GET or empty POST endpoints."""
    pass


class OutboxStatusResponse(BaseModel):
    pending_count: int = Field(default=0, description="Total events awaiting sync")
    in_flight_count: int = Field(default=0, description="Total events currently in flight")
    synced_count: int = Field(default=0, description="Total events successfully synced")
    failed_count: int = Field(default=0, description="Total events that failed max retry attempts")
    sync_enabled: bool = Field(default=False, description="Whether upstream cloud sync is configured")
    last_run_at: Optional[str] = Field(default=None, description="ISO timestamp of the most recent worker cycle")


class OutboxRetryResponse(BaseModel):
    reset_count: int = Field(default=0, description="Number of failed outbox events reset to pending")
    event_id: Optional[str] = Field(default=None, description="Event ID if a single event was retried")
    status: str = Field(default="pending", description="Target outbox status after reset")
