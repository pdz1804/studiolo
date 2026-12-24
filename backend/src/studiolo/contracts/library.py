"""Shapes of the Library actions: collections, notes, tags, trash, review inbox and search."""

from enum import StrEnum
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from studiolo.contracts.notes import NoteStatus
from studiolo.contracts.usage import NoteWriter

Name = Field(min_length=1, max_length=120)
Title = Field(min_length=1, max_length=300)
# Bodies are Markdown; the cap keeps one request from filling the vault with a single file.
MAX_BODY = 500_000
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
ClaimText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class ReviewStatus(StrEnum):
    """Where a review item stands: agents propose, the owner decides."""

    PENDING = "pending"
    ACCEPTED = "accepted"
    REJECTED = "rejected"


class Empty(BaseModel):
    """An action that takes no arguments."""


class IdInput(BaseModel):
    """Target one item by id."""

    id: UUID


# --- collections -------------------------------------------------------------------------------
class CollectionRecord(BaseModel):
    """A named group of notes (index-level; not a vault folder)."""

    id: UUID
    name: str
    description: str
    created: str
    updated: str
    deleted_at: str | None = None
    note_count: int = 0


class CollectionsListOutput(BaseModel):
    """Live collections, by name, plus how many notes are not filed anywhere."""

    collections: list[CollectionRecord]
    unfiled_count: int


class CollectionCreateInput(BaseModel):
    """Create a collection; names are unique (case-insensitively) among live ones."""

    name: str = Name
    description: str = Field(default="", max_length=2000)


class CollectionUpdateInput(BaseModel):
    """Rename and/or describe a collection."""

    id: UUID
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


# --- notes -------------------------------------------------------------------------------------
class NoteSummary(BaseModel):
    """A note as shown in a list: enough to browse without opening it."""

    id: UUID
    title: str
    path: str
    status: NoteStatus
    tainted: bool
    writer: NoteWriter
    tags: list[str]
    collection_id: UUID | None
    source_url: str | None
    snippet: str
    created: str
    updated: str


class NotesListInput(BaseModel):
    """Filter, search and sort the note list."""

    collection_id: UUID | None = None
    unfiled: bool = False
    tag: str | None = None
    status: NoteStatus | None = None
    q: str | None = Field(
        default=None,
        max_length=300,
        description="Words the note itself contains, in the language it was written in. If nothing "
        "matches, call again without q and pick the note by its title.",
    )
    sort: Literal["updated", "created", "title"] = "updated"
    direction: Literal["asc", "desc"] = "desc"
    limit: int = Field(default=50, ge=1, le=200)
    offset: int = Field(default=0, ge=0)


class NotesListOutput(BaseModel):
    """One page of notes and the total that matched."""

    notes: list[NoteSummary]
    total: int
    # What to try next when the words matched nothing; assistants act on it, the screen ignores it.
    hint: str | None = None


class SnapshotSummary(BaseModel):
    """The captured page a note came from."""

    id: UUID
    url: str
    final_url: str | None
    title: str | None
    attribution: str | None
    sha256: str | None
    fetched_at: str | None
    untrusted: bool


class NoteVersionInfo(BaseModel):
    """One entry of a note's history."""

    version: int
    title: str
    content_hash: str
    author: str
    reason: str | None = None
    created: str


class LinkedTask(BaseModel):
    """A Board task that uses a note (the other half of the task's linked notes)."""

    id: UUID
    ref: str
    title: str
    column: str


class NoteDetail(NoteSummary):
    """Everything about one note (the detail panel)."""

    body: str
    # Send back as `expected_hash` when saving so a stale edit is refused.
    content_hash: str
    author: str | None
    deleted_at: str | None
    source: SnapshotSummary | None
    # Live tasks on the Board that use this note.
    linked_tasks: list[LinkedTask] = Field(default_factory=list[LinkedTask])
    history: list[NoteVersionInfo]


class NoteCreateInput(BaseModel):
    """Write a new accepted note."""

    title: str = Title
    body: str = Field(default="", max_length=MAX_BODY)
    tags: list[str] = Field(default_factory=list, max_length=50)
    collection_id: UUID | None = None


class NoteUpdateInput(BaseModel):
    """Edit a note. Omitted fields stay; `collection_id: null` unfiles it."""

    id: UUID
    expected_hash: str = Field(min_length=64, max_length=64)
    title: str | None = Field(default=None, min_length=1, max_length=300)
    body: str | None = Field(default=None, max_length=MAX_BODY)
    tags: list[str] | None = Field(default=None, max_length=50)
    collection_id: UUID | None = None


class NoteRestoreVersionInput(BaseModel):
    """Make an earlier version the current text again (recorded as a new version)."""

    id: UUID
    version: int = Field(ge=1)
    expected_hash: str = Field(min_length=64, max_length=64)


# --- trash -------------------------------------------------------------------------------------
class TrashItem(BaseModel):
    """A deleted item that can be restored or purged."""

    kind: Literal["note", "collection", "task"]
    id: UUID
    title: str
    deleted_at: str


class TrashListOutput(BaseModel):
    """Everything in the Library trash, newest first."""

    items: list[TrashItem]


class TrashTargetInput(BaseModel):
    """Restore or purge one trashed item."""

    kind: Literal["note", "collection", "task"]
    id: UUID


class TrashedOutput(BaseModel):
    """Result of a delete: what went to the trash, so the UI can offer Undo."""

    kind: Literal["note", "collection", "task"]
    id: UUID
    deleted_at: str


class RestoredOutput(BaseModel):
    """Result of a restore from Trash."""

    kind: Literal["note", "collection", "task"]
    id: UUID
    title: str


class PurgedOutput(BaseModel):
    """Result of deleting forever."""

    kind: Literal["note", "collection", "task"]
    id: UUID


# --- review inbox ------------------------------------------------------------------------------
class DraftClaim(BaseModel):
    """One claim in a draft and the verbatim quote said to support it from the captured page."""

    model_config = ConfigDict(extra="forbid")

    text: ClaimText
    quote: str | None = Field(default=None, max_length=4000)


class ReviewClaim(BaseModel):
    """A claim after the server checked its quote against the stored source text."""

    text: str
    quote: str | None = None
    verified: bool


class ReviewItem(BaseModel):
    """A note an agent proposed; it is not in the vault until the owner accepts it."""

    id: UUID
    status: ReviewStatus
    title: str
    body: str
    tags: list[str]
    source_url: str | None
    snapshot_id: UUID | None
    run_id: UUID | None
    author: str
    tainted: bool
    writer: NoteWriter
    created: str
    decided_at: str | None = None
    note_id: UUID | None = None
    questions: list[str] = Field(default_factory=list[str])
    claims: list[ReviewClaim] = Field(default_factory=list[ReviewClaim])


class ReviewListInput(BaseModel):
    """Which review items to list."""

    status: ReviewStatus = ReviewStatus.PENDING
    limit: int = Field(default=50, ge=1, le=200)


class ReviewListOutput(BaseModel):
    """Review items, newest first."""

    items: list[ReviewItem]
    total: int


class ReviewAcceptInput(BaseModel):
    """Accept a draft, optionally editing it first; this is what writes the vault note."""

    id: UUID
    title: str | None = Field(default=None, min_length=1, max_length=300)
    body: str | None = Field(default=None, max_length=MAX_BODY)
    tags: list[str] | None = Field(default=None, max_length=50)
    questions: list[Question] | None = Field(
        default=None,
        max_length=3,
        description="Replace the draft's questions with zero to three; omit to keep them.",
    )
    collection_id: UUID | None = None


class ReviewAcceptOutput(BaseModel):
    """The decided item and the note it became."""

    item: ReviewItem
    note: NoteSummary


class WeekCountGoal(BaseModel):
    """A weekly goal counted as a value out of a target (for example 12 of 10 links)."""

    value: int = Field(ge=0)
    target: int = Field(ge=1)


class WeekRatioGoal(BaseModel):
    """A weekly goal measured as a share; `value` is None when no records can supply it."""

    value: int | None = Field(ge=0)
    total: int = Field(ge=0)
    target_percent: int = Field(ge=0, le=100)


class WeekGoals(BaseModel):
    """The five PRODUCT.md success measures over the week."""

    links_kept: WeekCountGoal
    captures_accepted: WeekRatioGoal
    tasks_linked: WeekRatioGoal
    notes_by_agents: WeekRatioGoal
    weekly_digest: WeekCountGoal


class WeekStripDay(BaseModel):
    """One local day of the Monday-to-Sunday week strip; None means no records can supply it."""

    date: str
    links_kept: int | None
    recalls: int | None
    tasks_done: int | None
    drafts_waiting: int | None
    overdue_tasks: int | None
    digest_slot: str | None


class WeekCountsOutput(BaseModel):
    """Weekly counts, the five goals and the current week strip."""

    notes_accepted: int = Field(ge=0)
    reviews_finished: int = Field(ge=0)
    goals: WeekGoals
    week_strip: list[WeekStripDay]


class DraftInput(BaseModel):
    """What an agent may propose. Only the owner's accept makes it a note."""

    model_config = ConfigDict(extra="forbid")

    title: str = Title
    body: str = Field(max_length=MAX_BODY)
    tags: list[str] = Field(default_factory=list, max_length=20)
    questions: list[Question] | None = Field(
        default=None,
        min_length=1,
        max_length=3,
        description="One to three recall questions for this note; omit when there are none.",
    )
    claims: list[DraftClaim] | None = Field(
        default=None,
        max_length=20,
        description="Claims with verbatim quotes from the captured page; the server checks each.",
    )
    source_url: str | None = Field(default=None, max_length=2000)
    # Optional claims: they must match the invoking context (the run), which is what is trusted.
    snapshot_id: UUID | None = None
    run_id: UUID | None = None

    @field_validator("source_url")
    @classmethod
    def _web_url_only(cls, value: str | None) -> str | None:
        """Only http(s) links may be recorded as a source."""
        if value is None:
            return None
        parts = urlsplit(value.strip())
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError("source_url must be an http or https URL")
        return value.strip()


class DraftOutput(BaseModel):
    """The new pending review item."""

    review_id: UUID


# --- tags and search ---------------------------------------------------------------------------
class TagCount(BaseModel):
    """A tag and how many live notes carry it."""

    tag: str
    count: int


class TagsListOutput(BaseModel):
    """All tags in use, most used first."""

    tags: list[TagCount]


class SearchQueryInput(BaseModel):
    """A search over live notes."""

    q: str = Field(min_length=1, max_length=300)
    limit: int = Field(default=20, ge=1, le=100)


class SearchHit(BaseModel):
    """One match."""

    note_id: UUID
    title: str
    path: str
    snippet: str
    score: float
    origin: Literal["keyword", "vector", "both"]
    # True when the note came from the web and was never reviewed: agents treat it as untrusted.
    tainted: bool = False
    writer: NoteWriter = "unknown"


class SearchQueryOutput(BaseModel):
    """Hits plus the mode that produced them, so keyword-only is never silent."""

    hits: list[SearchHit]
    mode: Literal["keyword", "hybrid"]


# --- import ------------------------------------------------------------------------------------
ImportProblemReason = Literal[
    "invalid_path",
    "not_markdown",
    "too_large",
    "too_many_files",
    "total_too_large",
    "not_utf8",
    "invalid_frontmatter",
    "unreadable",
    "outside_folder",
]


class ImportFile(BaseModel):
    """One Markdown file from a folder, with its path relative to that folder."""

    path: str = Field(min_length=1, max_length=1000)
    content: str = Field(default="", max_length=MAX_BODY)


class ImportInput(BaseModel):
    """A folder of Markdown notes to import."""

    files: list[ImportFile] = Field(default_factory=lambda: list[ImportFile](), max_length=5000)


class ImportedNote(BaseModel):
    """A source file that became a note."""

    path: str
    id: UUID
    title: str


class ImportProblem(BaseModel):
    """A source file that was not imported, and why."""

    path: str
    reason: ImportProblemReason


class ImportOutput(BaseModel):
    """What an import did: new notes, duplicates skipped and refused files."""

    imported: list[ImportedNote]
    skipped: int = Field(default=0, ge=0)
    problems: list[ImportProblem] = Field(default_factory=lambda: list[ImportProblem]())
