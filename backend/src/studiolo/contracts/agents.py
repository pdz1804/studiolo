"""Agent Specs (YAML) and the shapes of the agent catalogue actions."""

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

_ID = re.compile(r"^[a-z][a-z0-9-]{0,47}$")
_ACTION = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")
Tier = Literal["system", "yours"]
# Grants every action on the agent surface, including ones added later. Writes still ask first.
EVERY_ACTION = "*"
_ID_HINT = "use 1-48 lowercase letters, digits or dashes, starting with a letter"
MAX_SKILLS = 64
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Instructions = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)
]
SkillName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


def check_agent_id(value: str) -> str:
    """Return `value` if it is a well-formed agent id (never a path), else raise ValueError."""
    if not _ID.match(value):
        raise ValueError(_ID_HINT)
    return value


class AgentSpec(BaseModel):
    """What an agent is: instructions, a Model Profile name, and the actions it may call.

    This is the YAML document. It never names a raw model id (ADR 0003) and never holds a key.
    """

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    profile: str = "fast"
    instructions: str = Field(min_length=1, max_length=20_000)
    # Registry action names the agent may call, or "*" for all of them. Writes still stop at the
    # approval gate.
    allowed_actions: list[str] = Field(default_factory=lambda: list[str](), max_length=64)
    skills: list[str] = Field(default_factory=lambda: list[str](), max_length=64)
    # False for agents that run on their own trigger (the Distiller) and are not chat partners.
    chat: bool = True

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str) -> str:
        return check_agent_id(value)

    @field_validator("allowed_actions")
    @classmethod
    def _actions_shape(cls, value: list[str]) -> list[str]:
        bad = [a for a in value if a != EVERY_ACTION and not _ACTION.match(a)]
        if bad:
            raise ValueError(f"not an action name: {', '.join(bad)}")
        return list(dict.fromkeys(value))


class AgentRecord(BaseModel):
    """An agent as the catalogue shows it."""

    id: str
    tier: Tier
    spec: AgentSpec | None
    # Why a hand-edited file could not be loaded; the file is left alone.
    error: str | None = None
    enabled: bool = True
    # Grants that name actions this build does not expose to agents (yet): they are skipped.
    unavailable_actions: list[str] = Field(default_factory=lambda: list[str]())
    yaml_text: str = ""


class AgentsListInput(BaseModel):
    """No filter."""


class AgentsListOutput(BaseModel):
    """Yours first, then System; plus Yours that were deleted and can come back."""

    agents: list[AgentRecord]
    trashed: list[AgentRecord]
    # Action names an agent may be granted (agent surface), with their permission, for the builder.
    grantable: list["GrantableAction"]


class GrantableAction(BaseModel):
    """One action the builder may offer."""

    name: str
    permission: Literal["read", "write", "dangerous"]
    description: str


class AgentIdInput(BaseModel):
    """Target one agent. The id is a well-formed agent id, so it can never be a path."""

    id: str

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str) -> str:
        return check_agent_id(value)


class AgentSaveInput(BaseModel):
    """Create (`id` empty) or update one of Yours."""

    id: str | None = None
    name: Name
    description: str = Field(default="", max_length=500)
    profile: str = Field(default="fast", pattern=r"^[a-z][a-z0-9-]{0,31}$")
    instructions: Instructions
    allowed_actions: list[str] = Field(default_factory=lambda: list[str](), max_length=64)
    skills: list[SkillName] = Field(
        default_factory=lambda: list[SkillName](), max_length=MAX_SKILLS
    )

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str | None) -> str | None:
        return None if value is None else check_agent_id(value)


class AgentSetEnabledInput(BaseModel):
    """Turn an agent on or off."""

    id: str

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str) -> str:
        return check_agent_id(value)

    enabled: bool


class AgentSetEnabledOutput(BaseModel):
    """The new state."""

    id: str
    enabled: bool


class AgentDeletedOutput(BaseModel):
    """An agent of Yours moved to the trash (Undo restores it)."""

    id: str
