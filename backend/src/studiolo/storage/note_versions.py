"""Append-only note history: one full-text row per write, recorded by the vault write service."""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import utc_now_iso


@dataclass(frozen=True)
class VersionRow:
    """One stored version of a note."""

    version: int
    title: str
    content_hash: str
    author: str
    reason: str | None
    created: str


def append(
    session: Session,
    note_id: UUID,
    *,
    title: str,
    body: str,
    content_hash: str,
    author: str,
    reason: str | None = None,
) -> int:
    """Add the next version row (numbering starts at 1); returns its number."""
    key = str(note_id)
    last = session.execute(
        text("SELECT COALESCE(MAX(version), 0) FROM note_versions WHERE note_id = :i"), {"i": key}
    ).scalar()
    version = int(last or 0) + 1
    session.execute(
        text("INSERT INTO note_versions VALUES (:i, :v, :t, :b, :h, :a, :r, :c)"),
        {
            "i": key,
            "v": version,
            "t": title,
            "b": body,
            "h": content_hash,
            "a": author,
            "r": reason,
            "c": utc_now_iso(),
        },
    )
    return version


def list_versions(session: Session, note_id: UUID) -> list[VersionRow]:
    """History of a note, newest first (bodies stay in the table; the list is metadata only)."""
    rows = session.execute(
        text(
            "SELECT version, title, content_hash, author, reason, created FROM note_versions "
            "WHERE note_id = :i ORDER BY version DESC"
        ),
        {"i": str(note_id)},
    ).all()
    return [VersionRow(int(r[0]), str(r[1]), str(r[2]), str(r[3]), r[4], str(r[5])) for r in rows]


def get_version(session: Session, note_id: UUID, version: int) -> tuple[str, str]:
    """Return (title, body) of one stored version, or raise NOT_FOUND."""
    from studiolo.contracts.errors import AppError, ErrorCode

    row = session.execute(
        text("SELECT title, body FROM note_versions WHERE note_id = :i AND version = :v"),
        {"i": str(note_id), "v": version},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "that version does not exist")
    return str(row[0]), str(row[1])
