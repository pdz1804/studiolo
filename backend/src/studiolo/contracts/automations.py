"""Automations: a trigger that starts an agent run, and the record of every run."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from studiolo.contracts.agents import check_agent_id
from studiolo.contracts.skills import check_skill_name

TriggerKind = Literal["cron", "event", "file"]
AutomationRunStatus = Literal["queued", "running", "retrying", "succeeded", "failed"]
# App events an automation may listen to. Run and automation events are left out on purpose:
# an automation that reacted to its own runs could loop forever. `review.drafted` is left out
# too: `library.draft` is the one ungated agent write, so it could re-trigger its own automation.
EVENT_TOPICS = (
    "capture.fetched",
    "capture.failed",
    "review.accepted",
    "task.created",
    "task.moved",
    "recall.graded",
)
MAX_PROMPT = 4000
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class AutomationRun(BaseModel):
    """One attempt to run an automation, as the owner sees it."""

    id: UUID
    automation_id: UUID
    trigger_text: str
    status: AutomationRunStatus
    attempt: int
    run_id: UUID | None
    created_at: str
    started_at: str | None
    finished_at: str | None
    retry_at: str | None
    # A plain sentence, never a stack trace.
    error: str | None
    summary: str | None
    # True while this queued attempt waits for the monthly budget to allow it.
    waiting_for_budget: bool = False


class AutomationRecord(BaseModel):
    """An automation with its schedule state."""

    id: UUID
    name: str
    enabled: bool
    kind: TriggerKind
    cron: str | None
    topic: str | None
    watch_path: str | None
    agent_id: str
    skill: str | None
    prompt: str
    next_run_at: str | None
    last_run_at: str | None
    last_status: AutomationRunStatus | None
    last_error: str | None
    deleted_at: str | None = None
    created: str
    updated: str


class AutomationsListInput(BaseModel):
    """No filter."""


class AutomationsListOutput(BaseModel):
    """Live automations, deleted ones, and what a trigger may be."""

    automations: list[AutomationRecord]
    trashed: list[AutomationRecord]
    topics: list[str]
    # False when this process is not the running app (nothing will fire a schedule).
    scheduler_running: bool


class AutomationIdInput(BaseModel):
    """Target one automation."""

    id: UUID


class AutomationSaveInput(BaseModel):
    """Create (`id` empty) or update an automation."""

    id: UUID | None = None
    name: Name
    kind: TriggerKind
    cron: str | None = Field(default=None, max_length=100)
    topic: str | None = Field(default=None, max_length=60)
    watch_path: str | None = Field(default=None, max_length=200)
    agent_id: str
    skill: str | None = None
    prompt: str = Field(default="", max_length=MAX_PROMPT)

    @model_validator(mode="after")
    def _shape(self) -> "AutomationSaveInput":
        check_agent_id(self.agent_id)
        if self.skill:
            check_skill_name(self.skill)
        if not self.skill and not self.prompt.strip():
            raise ValueError("give the automation a skill or a prompt to run")
        return self


class AutomationSetEnabledInput(BaseModel):
    """Turn an automation on or off."""

    id: UUID
    enabled: bool


class AutomationRunsInput(BaseModel):
    """History of one automation."""

    id: UUID
    limit: int = Field(default=20, ge=1, le=100)


class AutomationRunsOutput(BaseModel):
    """Attempts, newest first."""

    runs: list[AutomationRun]


class AutomationRunNowOutput(BaseModel):
    """The run that was started."""

    run: AutomationRun
