"""Shapes of the capture actions."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

SnapshotStatus = Literal["queued", "fetching", "fetched", "failed"]
MAX_URL = 2000


class CaptureSubmitInput(BaseModel):
    """A page to capture. Only http and https are accepted."""

    url: str = Field(min_length=1, max_length=MAX_URL)


class CaptureSubmitOutput(BaseModel):
    """The queued capture; progress arrives as events and through `capture.get`."""

    snapshot_id: UUID
    status: SnapshotStatus


class CaptureGetInput(BaseModel):
    """Target one capture."""

    snapshot_id: UUID


class CaptureStatus(BaseModel):
    """Where a capture is: fetch, the Distill run, and the drafts it produced."""

    snapshot_id: UUID
    url: str
    final_url: str | None
    title: str | None
    status: SnapshotStatus
    error: str | None
    untrusted: bool
    run_id: UUID | None
    draft_ids: list[UUID]
    created: str
    fetched_at: str | None
