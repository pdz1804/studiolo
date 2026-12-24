"""Spaced review: which notes are due and how the owner graded them."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from studiolo.contracts.usage import NoteWriter

# What the owner presses after trying to remember a note, mapped to an SM-2 quality 0-5.
Grade = Literal["forgot", "hard", "good", "easy"]


class RecallDueInput(BaseModel):
    """Ask for the notes due for review today."""

    limit: int = Field(default=10, ge=1, le=50)


class RecallPreview(BaseModel):
    """What one grade would schedule next, from the note's current schedule."""

    grade: Grade
    due_on: str
    interval_days: int


class RecallItem(BaseModel):
    """One note to review."""

    note_id: UUID
    title: str
    due_on: str
    # 0 for a note that was never graded.
    reps: int
    snippet: str
    # True for a note that came from the web: an agent that reads it is marked tainted.
    tainted: bool = False
    writer: NoteWriter = "unknown"
    # The note's stored questions, or its title when it has none.
    questions: list[str]
    # Next date and interval for each grade, in forgot, hard, good, easy order.
    previews: list[RecallPreview]


class RecallDueOutput(BaseModel):
    """Notes due on or before today (graded ones first, then never-graded, oldest first)."""

    today: str
    items: list[RecallItem]
    total: int


class RecallNoteInput(BaseModel):
    """Target one note."""

    note_id: UUID


class RecallState(BaseModel):
    """A note's review schedule (null fields: never graded)."""

    note_id: UUID
    due_on: str | None
    interval_days: int | None
    reps: int
    ease: float | None


class RecallGradeInput(BaseModel):
    """Grade how well a note was remembered."""

    note_id: UUID
    grade: Grade
