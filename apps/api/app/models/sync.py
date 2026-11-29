from pydantic import BaseModel, Field
from typing import Optional


class EmptyRequest(BaseModel):
    """Empty payload representation for GET or empty POST endpoints."""
    pass


class OutboxStatusResponse(BaseModel):
    pending_count: int = Field(default=0, description="Total events awaiting sync")
    synced_count: int = Field(default=0, description="Total events successfully synced")
    failed_count: int = Field(default=0, description="Total events that failed max retry attempts")
    last_run_at: Optional[str] = Field(default=None, description="ISO timestamp of the most recent worker cycle")
