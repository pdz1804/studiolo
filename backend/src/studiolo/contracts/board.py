"""Shapes of the Board actions: tasks, checklist, comments, note links, proposals."""

from datetime import date
from enum import StrEnum
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

# Trimmed first, so a title of spaces is empty and rejected rather than stored blank.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Body = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
# Same order of magnitude the Library allows for a note body: one request cannot fill the database.
MAX_TEXT = 100_000


class Column(StrEnum):
    """Where a task stands. `blocked` is for work waiting on something outside the owner's hands."""

    INBOX = "inbox"
    TODO = "todo"
    DOING = "doing"
    REVIEW = "review"
    DONE = "done"
    BLOCKED = "blocked"


class Priority(StrEnum):
    """How much a task matters."""

    MUST = "must"
    SHOULD = "should"
    COULD = "could"


COLUMN_LABELS: dict[Column, str] = {
    Column.INBOX: "Inbox",
    Column.TODO: "To do",
    Column.DOING: "Doing",
    Column.REVIEW: "Review",
    Column.DONE: "Done",
    Column.BLOCKED: "Blocked",
}


class TaskIdInput(BaseModel):
    """Target one task by id."""

    id: UUID


class ChecklistItem(BaseModel):
    """One line of a task's checklist."""

    id: UUID
    text: str
    done: bool
    order: int


class TaskComment(BaseModel):
    """A comment; `author` is `user` or `agent:<run or name>`, taken from the caller."""

    id: UUID
    author: str
    body: str
    created: str


class TaskHistoryEntry(BaseModel):
    """One change to a task, oldest first."""

    at: str
    actor: str
    kind: str
    detail: str


class LinkedNote(BaseModel):
    """A note a task is based on. A trashed note stays linked and is flagged."""

    id: UUID
    title: str
    trashed: bool


class TaskSummary(BaseModel):
    """A task as a card or a list row."""

    id: UUID
    ref: str
    title: str
    column: Column
    priority: Priority
    due: date | None
    owner: str
    order_key: str
    checklist_done: int
    checklist_total: int
    note_count: int
    comment_count: int
    # Bumped by `update`; send it back as `expected_version` so a stale edit is refused.
    version: int
    created: str
    updated: str
    deleted_at: str | None = None


class TaskDetail(TaskSummary):
    """Everything about one task (the panel)."""

    description: str
    checklist: list[ChecklistItem]
    notes: list[LinkedNote]
    comments: list[TaskComment]
    history: list[TaskHistoryEntry]


class TasksListInput(BaseModel):
    """Filter the board. Results come back in board order: column, then `order_key`."""

    column: Column | None = Field(
        default=None,
        description="One column. Leave out for the whole board: unfinished tasks are in inbox, "
        "todo, doing and blocked, so one column is never all of them.",
    )
    priority: Priority | None = None
    due_on_or_before: date | None = Field(
        default=None,
        description="Only tasks due on this day or earlier; tasks without a due date are left out.",
    )
    include_done: bool = Field(
        default=True,
        description="Include tasks in the done column. Set false to leave them out before the "
        "limit is applied; total then counts only the remaining tasks.",
    )
    owner: str | None = Field(default=None, max_length=120)
    q: str | None = Field(
        default=None,
        max_length=300,
        description="Words the task itself contains, in the language it was written in. If nothing "
        "matches, call again without q and pick the task by its meaning.",
    )
    limit: int = Field(default=500, ge=1, le=1000)


class TasksListOutput(BaseModel):
    """Tasks plus how many matched."""

    tasks: list[TaskSummary]
    total: int
    # What to try next when the words matched nothing; assistants act on it, the screen ignores it.
    hint: str | None = None


class TaskForNoteInput(BaseModel):
    """The live tasks that use a note."""

    note_id: UUID


class TaskCreateInput(BaseModel):
    """Add a task at the end of a column."""

    title: Name
    description: str = Field(default="", max_length=MAX_TEXT)
    column: Column = Column.INBOX
    priority: Priority = Priority.SHOULD
    due: date | None = None
    owner: str = Field(default="", max_length=120)
    checklist: list[str] = Field(default_factory=list, max_length=50)
    note_ids: list[UUID] = Field(default_factory=list[UUID], max_length=50)


class TaskUpdateInput(BaseModel):
    """Edit a task. Omitted fields stay; `due: null` clears the date."""

    id: UUID
    expected_version: int = Field(ge=1)
    title: Name | None = None
    description: str | None = Field(default=None, max_length=MAX_TEXT)
    column: Column | None = None
    priority: Priority | None = None
    due: date | None = None
    owner: str | None = Field(default=None, max_length=120)


class TaskMoveInput(BaseModel):
    """Put a task in `column`, before `before_id` (or at the end when omitted).

    The server computes the new `order_key` from the neighbours it finds under the write lock.
    """

    id: UUID
    column: Column
    before_id: UUID | None = None


class ChecklistAddInput(BaseModel):
    """Add a line to the end of the checklist."""

    id: UUID
    text: Line


class ChecklistToggleInput(BaseModel):
    """Tick or untick a line."""

    id: UUID
    item_id: UUID
    done: bool


class ChecklistEditInput(BaseModel):
    """Reword a line."""

    id: UUID
    item_id: UUID
    text: Line


class ChecklistRemoveInput(BaseModel):
    """Delete a line."""

    id: UUID
    item_id: UUID


class CommentAddInput(BaseModel):
    """Comment on a task; the author comes from who is calling, never from the payload."""

    id: UUID
    body: Body


class NoteLinkInput(BaseModel):
    """Link a task to a note, or remove the link."""

    id: UUID
    note_id: UUID


class TaskTrashedOutput(BaseModel):
    """Result of a delete: enough for the UI to offer Undo."""

    id: UUID
    ref: str
    deleted_at: str


class TaskPurgedOutput(BaseModel):
    """Result of deleting a task forever."""

    id: UUID
    ref: str


class TaskProposal(BaseModel):
    """A write an agent asked for that waits for the owner (a pending board approval)."""

    approval_id: UUID
    action: str
    actor: str
    # None while the proposal is to create a task that does not exist yet.
    task_id: UUID | None
    summary: str
    column: Column | None
    created_at: str


class ProposalsOutput(BaseModel):
    """Pending proposals on the board, newest first."""

    proposals: list[TaskProposal]
