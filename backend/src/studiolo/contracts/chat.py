"""Shapes of Chat threads and messages."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

DEFAULT_TITLE = "New chat"


class ThreadRecord(BaseModel):
    """A chat thread in the list."""

    id: UUID
    title: str
    agent_id: str
    # True once untrusted content entered the thread; its agents stay attenuated from then on.
    tainted: bool
    created: str
    updated: str
    deleted_at: str | None = None


class ChatSource(BaseModel):
    """A note an answer cited as [n]."""

    n: int
    note_id: str
    title: str


class ChatMessage(BaseModel):
    """One message on screen."""

    id: UUID
    seq: int
    role: Literal["user", "assistant"]
    text: str
    agent_id: str | None
    # The run behind an answer: its steps and approvals are shown under it.
    run_id: UUID | None
    sources: list[ChatSource]
    created: str


class ThreadsListInput(BaseModel):
    """No filter."""


class ThreadsListOutput(BaseModel):
    """Live threads (newest first) and deleted ones that can come back."""

    threads: list[ThreadRecord]
    trashed: list[ThreadRecord]


class ThreadCreateInput(BaseModel):
    """Start a thread with an agent."""

    agent_id: str = "librarian"
    title: str = Field(default=DEFAULT_TITLE, min_length=1, max_length=120)


class ThreadRenameInput(BaseModel):
    """Rename a thread."""

    id: UUID
    title: str = Field(min_length=1, max_length=120)


class ThreadIdInput(BaseModel):
    """Target one thread."""

    id: UUID


class ThreadDetail(BaseModel):
    """A thread with every message."""

    thread: ThreadRecord
    messages: list[ChatMessage]
