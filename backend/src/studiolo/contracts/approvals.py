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


class ApprovalsListInput(BaseModel):
    """Filter for `approvals.list`."""

    status: ApprovalStatus | None = None
    limit: int = Field(default=50, ge=1, le=200)


class ApprovalsListOutput(BaseModel):
    """Approvals, newest first."""

    approvals: list[ApprovalRecord]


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
