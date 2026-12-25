"""Shapes of the capture actions."""

from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

SnapshotStatus = Literal["queued", "fetching", "fetched", "failed", "waiting_for_budget"]
# Where a failed capture stopped. `waiting_for_model` means the page was fetched but no drafting
# model is set up yet.
CaptureStep = Literal["fetch", "extract", "distill", "waiting_for_model"]
ListFilter = Literal["failed", "dismissed"]
MAX_URL = 2000


class CaptureSubmitInput(BaseModel):
    """A page to capture. Only http and https are accepted."""

    url: str = Field(min_length=1, max_length=MAX_URL)


class CaptureSubmitOutput(BaseModel):
    """The queued capture; progress arrives as events and through `capture.get`."""

    snapshot_id: UUID
    status: SnapshotStatus


class CaptureListInput(BaseModel):
    """Which captures to list: those that failed, or the failed ones the owner dismissed."""

    filter: ListFilter = "failed"


class CaptureGetInput(BaseModel):
    """Target one capture."""

    snapshot_id: UUID


class CaptureLookupInput(BaseModel):
    """Find one capture, by its own id or by the request that asked for it. Give exactly one."""

    snapshot_id: UUID | None = Field(default=None, description="The id of the capture.")
    approval_id: UUID | None = Field(
        default=None,
        description="The approval id `capture.submit` returned to you; works once approved.",
    )

    @model_validator(mode="after")
    def _exactly_one_id(self) -> Self:
        if (self.snapshot_id is None) == (self.approval_id is None):
            raise ValueError("give either snapshot_id or approval_id")
        return self


class CaptureStatus(BaseModel):
    """Where a capture is: fetch, the Distill run, and the drafts it produced."""

    snapshot_id: UUID
    url: str
    final_url: str | None
    title: str | None
    status: SnapshotStatus
    error: str | None  # the plain-language reason when failed; never a stack trace or a host
    failed_step: CaptureStep | None
    failure_code: str | None
    attempts: int
    failed_at: str | None
    dismissed: bool
    untrusted: bool
    run_id: UUID | None
    draft_ids: list[UUID]
    created: str
    fetched_at: str | None


class CaptureListOutput(BaseModel):
    """Failed captures, newest failure first."""

    captures: list[CaptureStatus]
    total: int  # every match; nothing is cut off


class CaptureSourceOutput(BaseModel):
    """The stored page text a capture kept for its draft; still untrusted."""

    snapshot_id: UUID
    url: str
    final_url: str | None
    title: str | None
    content: str
    untrusted: bool
