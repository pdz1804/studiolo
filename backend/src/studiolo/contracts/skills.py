"""Skills (SKILL.md folders) and the shapes of the skill catalogue actions."""

import re
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from studiolo.contracts.agents import GrantableAction, Tier

_NAME = re.compile(r"^[a-z][a-z0-9-]{0,47}$")
_ACTION = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")
_NAME_HINT = "use 1-48 lowercase letters, digits or dashes, starting with a letter"
Body = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def check_skill_name(value: str) -> str:
    """Return `value` if it is a well-formed skill name (never a path), else raise ValueError."""
    if not _NAME.match(value):
        raise ValueError(_NAME_HINT)
    return value


class SkillManifest(BaseModel):
    """The frontmatter of a SKILL.md: what the skill is for and which actions it may use.

    `name` and `description` are the Agent Skills fields. `allowed_actions` is the grant: the
    registry actions the skill may call, never more than the agent running it already has.
    """

    model_config = ConfigDict(extra="ignore")

    name: str
    description: str = Field(min_length=1, max_length=500)
    allowed_actions: list[str] = Field(default_factory=lambda: list[str](), max_length=64)

    @field_validator("name")
    @classmethod
    def _name_shape(cls, value: str) -> str:
        return check_skill_name(value)

    @field_validator("allowed_actions")
    @classmethod
    def _actions_shape(cls, value: list[str]) -> list[str]:
        bad = [a for a in value if not _ACTION.match(a)]
        if bad:
            raise ValueError(f"not an action name: {', '.join(bad)}")
        return list(dict.fromkeys(value))


class SkillRecord(BaseModel):
    """A skill as the catalogue shows it."""

    id: str
    tier: Tier
    manifest: SkillManifest | None
    # Markdown after the frontmatter: what the model is told when the skill runs.
    body: str = ""
    # Why a hand-edited file could not be loaded; the folder is left untouched.
    error: str | None = None
    # Grants that name actions agents cannot call in this build: reported, never fatal.
    unavailable_actions: list[str] = Field(default_factory=lambda: list[str]())
    # Other files in the skill folder (Agent Skills resources), relative paths.
    resources: list[str] = Field(default_factory=lambda: list[str]())
    # Agents that attach this skill.
    used_by: list[str] = Field(default_factory=lambda: list[str]())
    skill_md: str = ""


class SkillsListInput(BaseModel):
    """No filter."""


class SkillsListOutput(BaseModel):
    """Yours first, then System; plus Yours that were deleted and can come back."""

    skills: list[SkillRecord]
    trashed: list[SkillRecord]
    grantable: list[GrantableAction]


class SkillIdInput(BaseModel):
    """Target one skill. The id is a well-formed name, so it can never be a path."""

    id: str

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str) -> str:
        return check_skill_name(value)


class SkillOpenOutput(BaseModel):
    """What an agent gets when it opens a skill."""

    id: str
    instructions: str


class SkillSaveInput(BaseModel):
    """Create (`id` empty) or update one of Yours."""

    id: str | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    description: Description
    body: Body
    allowed_actions: list[str] = Field(default_factory=lambda: list[str](), max_length=64)

    @field_validator("id")
    @classmethod
    def _id_shape(cls, value: str | None) -> str | None:
        return None if value is None else check_skill_name(value)


class SkillDeletedOutput(BaseModel):
    """A skill of Yours moved to the trash (Undo restores it)."""

    id: str
