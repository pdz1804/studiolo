"""Note index shapes shared by storage, kernel and the API."""

from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel


class NoteStatus(StrEnum):
    """Lifecycle of a note: agents draft, the owner accepts."""

    DRAFT = "draft"
    ACCEPTED = "accepted"


class NoteRecord(BaseModel):
    """One row of the notes index (the vault file stays the source of truth)."""

    id: UUID
    path: str
    title: str
    status: NoteStatus
    tainted: bool
    content_hash: str
    created: str
    updated: str
    deleted_at: str | None = None


class ReindexReport(BaseModel):
    """Outcome of rebuilding the index from the vault."""

    added: int
    updated: int
    unchanged: int
    removed: int
    skipped: list[str]
