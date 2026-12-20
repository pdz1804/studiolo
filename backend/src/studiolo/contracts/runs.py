"""Shapes of the agent run log (`runs.get`, `runs.list`) and the capture status action."""

from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field


class RunStatus(StrEnum):
    """Lifecycle of one agent run."""

    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    STOPPED = "stopped"  # the owner stopped the answer; not a failure


class RunStep(BaseModel):
    """One thing an agent did, recorded as it happened."""

    n: int
    kind: str
    name: str | None
    detail: str | None
    created_at: str
    # True when the whole tool result was kept (it was longer than `detail`).
    has_full: bool = False
    # The whole result; filled in only for the step `runs.get` was asked to open in full.
    full_detail: str | None = None
    # The model's id for the tool call a `tool_call` or `tool_result` step belongs to. Parallel
    # calls finish in any order, so this (not the order) says which result answers which call.
    # Runs saved before it was kept have none.
    call_id: str | None = None


class RunRecord(BaseModel):
    """A persisted agent run."""

    id: UUID
    trigger: str
    status: RunStatus
    agent_id: str | None
    subject: str | None
    model_profile: str | None
    steps: int
    input_tokens: int
    output_tokens: int
    started_at: str
    finished_at: str | None
    error: str | None
    # The profile's provider (never pydantic-ai's `system`) and model id; empty on old runs.
    provider: str | None = None
    model_id: str | None = None
    cache_read_tokens: int | None = None
    cache_write_tokens: int | None = None
    reasoning_tokens: int | None = None
    # Estimated cost in US dollars from pydantic-ai; empty when unknown, local, or pre-tracking.
    cost_usd: float | None = None
    price_version: str | None = None
    # True for Ollama or loopback addresses; False for remote; None for runs before cost tracking.
    is_local: bool | None = None


def cost_note(run: RunRecord) -> str | None:
    """Return the display label when a run has no dollar estimate, or None when it is priced."""
    if run.cost_usd is not None:
        return None
    if run.is_local is True:
        return "local, no charge"
    if run.price_version is None and run.finished_at is not None:
        return "before cost tracking"
    return "price unknown"


class RunDetail(RunRecord):
    """A run with its steps."""

    step_log: list[RunStep]


class RunsGetInput(BaseModel):
    """Target one run, and optionally one step whose whole tool result should come back."""

    id: UUID
    full_step: int | None = Field(default=None, ge=1)


class RunsListInput(BaseModel):
    """Recent runs."""

    limit: int = Field(default=20, ge=1, le=200)


class RunsListOutput(BaseModel):
    """Runs, newest first."""

    runs: list[RunRecord]
