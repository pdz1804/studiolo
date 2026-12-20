"""Typed application errors with stable codes, rendered as RFC 7807-style JSON problems."""

from enum import StrEnum

from pydantic import BaseModel


class ErrorCode(StrEnum):
    """Stable machine-readable codes; clients may switch on these, never on messages."""

    INVALID_INPUT = "invalid_input"
    UNAUTHORIZED = "unauthorized"
    FORBIDDEN_ORIGIN = "forbidden_origin"
    SURFACE_NOT_EXPOSED = "surface_not_exposed"
    TAINTED_CONTEXT = "tainted_context"
    ACTION_NOT_FOUND = "action_not_found"
    NOT_FOUND = "not_found"
    CONFLICT = "conflict"
    IDEMPOTENCY_CONFLICT = "idempotency_conflict"
    APPROVAL_ALREADY_DECIDED = "approval_already_decided"
    APPROVAL_STALE = "approval_stale"
    INVALID_PATH = "invalid_path"
    REINDEX_REFUSED = "reindex_refused"
    VAULT_ERROR = "vault_error"
    MODEL_UNAVAILABLE = "model_unavailable"
    CAPTURE_REJECTED = "capture_rejected"
    FETCH_FAILED = "fetch_failed"
    BUDGET_REACHED = "budget_reached"
    MIGRATION_ERROR = "migration_error"
    INTERNAL = "internal_error"


# HTTP status each code maps to when it reaches the API surface.
STATUS_BY_CODE: dict[ErrorCode, int] = {
    ErrorCode.INVALID_INPUT: 422,
    ErrorCode.UNAUTHORIZED: 401,
    ErrorCode.FORBIDDEN_ORIGIN: 403,
    ErrorCode.SURFACE_NOT_EXPOSED: 403,
    ErrorCode.TAINTED_CONTEXT: 403,
    ErrorCode.ACTION_NOT_FOUND: 404,
    ErrorCode.NOT_FOUND: 404,
    ErrorCode.CONFLICT: 409,
    ErrorCode.IDEMPOTENCY_CONFLICT: 409,
    ErrorCode.APPROVAL_ALREADY_DECIDED: 409,
    ErrorCode.APPROVAL_STALE: 409,
    ErrorCode.INVALID_PATH: 422,
    ErrorCode.REINDEX_REFUSED: 409,
    ErrorCode.VAULT_ERROR: 500,
    ErrorCode.MODEL_UNAVAILABLE: 503,
    ErrorCode.CAPTURE_REJECTED: 422,
    ErrorCode.FETCH_FAILED: 502,
    ErrorCode.BUDGET_REACHED: 409,
    ErrorCode.MIGRATION_ERROR: 500,
    ErrorCode.INTERNAL: 500,
}


class Problem(BaseModel):
    """JSON problem body (`application/problem+json`) returned for every API error."""

    type: str
    title: str
    status: int
    detail: str
    code: ErrorCode


class AppError(Exception):
    """Base class for expected failures; carries a stable code and a safe message."""

    def __init__(self, code: ErrorCode, message: str) -> None:
        """Create the error; `message` must be safe to show to a client."""
        super().__init__(message)
        self.code = code
        self.message = message

    @property
    def status(self) -> int:
        """HTTP status for this error's code."""
        return STATUS_BY_CODE[self.code]

    def to_problem(self) -> Problem:
        """Render as a problem document."""
        return Problem(
            type=f"urn:studiolo:error:{self.code.value}",
            title=self.code.value.replace("_", " ").capitalize(),
            status=self.status,
            detail=self.message,
            code=self.code,
        )
