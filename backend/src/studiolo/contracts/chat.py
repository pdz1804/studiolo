"""Shapes of Chat threads and messages."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

DEFAULT_TITLE = "New chat"


class ChatStreamStatus(BaseModel):
    """Transient `data-chat-status` event on the chat SSE stream."""

    phase: Literal["compacting", "answering"]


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


QuestionStyle = Literal["buttons", "checkboxes", "text"]
QuestionKind = Literal["ask", "budget"]


class QuestionAnswer(BaseModel):
    """What the owner answered: the options they picked, words they typed, or "you decide"."""

    choices: list[str] = Field(default_factory=lambda: list[str](), max_length=8)
    text: str = Field(default="", max_length=2000)
    you_decide: bool = False


class QuestionAnswerRequest(QuestionAnswer):
    """The owner's answer to the waiting question, sent with the next chat turn."""

    question_id: UUID


class ChatQuestion(BaseModel):
    """A question the assistant asked the owner, waiting or answered."""

    id: UUID
    # The run that asked, and the model's id for the call: the answer resumes exactly that call.
    run_id: UUID
    call_id: str
    question: str
    style: QuestionStyle
    options: list[str]
    # "budget" is the question asked before a send once the month's budget is reached.
    kind: QuestionKind = "ask"
    # The message kept waiting while a budget question is open.
    pending_text: str | None = None
    # Empty until the run that used the answer has been saved.
    answer: QuestionAnswer | None
    created: str
    answered_at: str | None


class ThreadsListInput(BaseModel):
    """No filter."""


class ThreadsListOutput(BaseModel):
    """Live threads (newest first) and deleted ones that can come back."""

    threads: list[ThreadRecord]
    trashed: list[ThreadRecord]


class ThreadCreateInput(BaseModel):
    """Start a thread with an agent."""

    agent_id: str = "studiolo"
    title: str = Field(default=DEFAULT_TITLE, min_length=1, max_length=120)


class ThreadRenameInput(BaseModel):
    """Rename a thread."""

    id: UUID
    title: str = Field(min_length=1, max_length=120)


class ThreadIdInput(BaseModel):
    """Target one thread."""

    id: UUID


class ChatFile(BaseModel):
    """A file attached to a chat. Its bytes are kept under `id`; `name` is only shown."""

    id: UUID
    thread_id: UUID
    name: str
    media_type: str
    size_bytes: int
    # Empty until the document has been read.
    pages: int | None
    # The message the file was sent with, empty until it is sent.
    message_id: UUID | None
    created: str


class ThreadFilesInput(BaseModel):
    """The chat whose files are wanted."""

    thread_id: UUID


class ThreadFilesOutput(BaseModel):
    """A chat's files, oldest first."""

    files: list[ChatFile]


class ChatFileInput(BaseModel):
    """Target one file of one chat."""

    thread_id: UUID
    id: UUID


class FileReadInput(BaseModel):
    """Which pages of which attached file to read."""

    file_id: UUID = Field(description="The id from the list of files attached to this chat.")
    first_page: int = Field(default=1, ge=1, description="The first page to read, from 1.")
    last_page: int | None = Field(
        default=None, ge=1, description="The last page to read; leave empty for a few pages."
    )
    start_char: int = Field(
        default=0, ge=0, description="Where to go on inside first_page: the next_char you got."
    )


class FilePage(BaseModel):
    """The text of one page."""

    page: int
    text: str


class FileReadOutput(BaseModel):
    """Pages of an attached file. It is outside content, like a web page."""

    name: str
    page_count: int | None = None
    pages: list[FilePage] = Field(default_factory=lambda: list[FilePage]())
    # Where to go on, when the file has more than was returned.
    next_page: int | None = None
    next_char: int = 0
    note: str = ""
    # Always true: it marks the run as influenced by untrusted content.
    tainted: bool = True


class ThreadPurgedOutput(BaseModel):
    """The chat that was deleted for good."""

    id: UUID


class ThreadDetail(BaseModel):
    """A thread with every message."""

    thread: ThreadRecord
    messages: list[ChatMessage]
    # Every question the assistant asked in this thread, oldest first.
    questions: list[ChatQuestion]


class ChatUsage(BaseModel):
    """What one chat has used and cost so far: the context ring and its hover card."""

    # The latest chat request's input tokens, and the compaction point for this chat's window.
    context_tokens: int
    context_window: int
    compact_at: int
    provider: str | None = None
    model: str | None = None
    # Sum of the priced runs (answers and summaries) in US dollars; empty when no run has a price.
    cost_usd: float | None = None
    priced_runs: int = 0
    # Finished runs whose cost is unknown (local runs are not counted as left out).
    unpriced_runs: int = 0
    # Display label when no amount is known: "local, no charge", "before cost tracking",
    # "no usage" or "price unknown".
    cost_note: str | None = None
    # Remembered summary of older turns and how many original messages it stands for.
    summary: str = ""
    summary_messages: int = 0
