"""Approval and invocation result shapes."""

from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class ApprovalStatus(StrEnum):
    """State of a persisted approval request."""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"


class ApprovalRequired(BaseModel):
    """Returned instead of a result when the gate holds an invocation for the owner."""

    status: Literal["approval_required"] = "approval_required"
    approval_id: UUID
    action: str


class DiffPiece(BaseModel):
    """One run of words in a text change: kept as it is, added, or removed."""

    op: Literal["keep", "add", "del"]
    text: str


class FieldChange(BaseModel):
    """One field a held write would change, as it is now and as it would be.

    `before` is empty for a field that does not exist yet (a new item). `diff` is set for long
    text, so a reader can see which words go and which stay.
    """

    key: str
    label: str
    before: str | None = None
    after: str | None = None
    diff: list[DiffPiece] | None = None
    # False when `diff` shows a long stretch as removed and added whole because the exact change
    # in it could not be found: the new text has to be read in full.
    pinpointed: bool = True


class ApprovalPreview(BaseModel):
    """What a held write would do, read against the data as it is when the card is drawn.

    `stale` means the target changed or went away after the request was made; the fields then show
    the current values next to the proposed ones, and `can_apply` says whether the gate would still
    run the request as written.
    """

    kind: Literal["create", "update", "move", "comment"]
    summary: str
    target: str | None = None
    fields: list[FieldChange] = Field(default_factory=list[FieldChange])
    stale: bool = False
    stale_reason: str | None = None
    can_apply: bool = True


class ApprovalRecord(BaseModel):
    """A stored approval request."""

    id: UUID
    action: str
    action_version: int
    surface: str
    actor: str
    tainted: bool
    status: ApprovalStatus
    input: dict[str, object]
    created_at: str
    decided_at: str | None = None
    decided_by: str | None = None
    reason: str | None = None
    result: dict[str, object] | None = None
    # What the request asks, in words, for actions that can describe themselves; a request stored
    # before that (or one that cannot) has none and shows its plain input instead.
    summary: str | None = None
    # Only `approvals.get` fills this: comparing texts is too much work to do for a whole list.
    preview: ApprovalPreview | None = None


class ApprovalsListInput(BaseModel):
    """Filter for `approvals.list`."""

    status: ApprovalStatus | None = None
    action_prefix: str | None = None
    limit: int = Field(default=50, ge=1, le=200)


class ApprovalsListOutput(BaseModel):
    """Approvals, newest first, plus how many matched."""

    approvals: list[ApprovalRecord]
    total: int


class ApprovalGetInput(BaseModel):
    """Which approval `approvals.get` reads."""

    approval_id: UUID


class ApprovalDecideInput(BaseModel):
    """The owner's decision on a pending approval."""

    approval_id: UUID
    decision: Literal["approve", "deny"]
    reason: str | None = None


class ApprovalDecideOutput(BaseModel):
    """Decision outcome; `result` holds the executed action's output on approve."""

    approval_id: UUID
    status: ApprovalStatus
    result: dict[str, object] | None = None
