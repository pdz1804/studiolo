"""App-wide display choices, and the Agents & tools list with its saved tool check."""

from typing import Literal

from pydantic import BaseModel, Field


class ChatSettings(BaseModel):
    """What a chat shows on screen."""

    show_thinking: bool = Field(
        default=True,
        description="Show the thinking box in chat.",
    )


ToolPermission = Literal["read", "write", "dangerous"]


class ToolCheckResult(BaseModel):
    """How many of one tool's test questions loaded the right tool."""

    passed: int = Field(ge=0)
    asked: int = Field(ge=0)


class MissedQuestion(BaseModel):
    """A test question the finder loaded the wrong tool for."""

    question: str
    want: str


class ToolCheckScore(BaseModel):
    """The saved result of the last tool check, written by `pnpm tools:index`."""

    score: float = Field(ge=0, le=1, description="Share of questions where the right tool loaded.")
    questions: int = Field(ge=0, description="How many test questions the check asked.")
    passed: int = Field(ge=0)
    checked_at: str = Field(description="When the check ran, in UTC.")
    version: str = Field(description="The Studiolo version the check ran on.")
    missed: list[MissedQuestion] = Field(default_factory=list[MissedQuestion])
    tools: dict[str, ToolCheckResult] = Field(default_factory=dict)


class ToolInfo(BaseModel):
    """One tool or built-in skill the assistant can use, with its saved check score."""

    id: str
    description: str
    permission: ToolPermission | None = Field(
        default=None,
        description="read, write or dangerous; empty for a built-in skill.",
    )
    score: ToolCheckResult | None = None


class AgentsSettingsOutput(BaseModel):
    """Every agent tool and built-in skill, plus the saved tool check score."""

    score: ToolCheckScore | None
    tools: list[ToolInfo]
