"""SQL for the notes index: rows, FTS entries and text chunks (shared by writes and reindex)."""

from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.notes import NoteRecord, NoteStatus
from studiolo.storage import note_props
from studiolo.storage.search import fold

CHUNK_CHARS = 900


def chunk_text(body: str) -> list[str]:
    """Deterministically split a body into paragraph-packed chunks of at most CHUNK_CHARS."""
    chunks: list[str] = []
    current = ""
    for paragraph in (p.strip() for p in body.split("\n\n")):
        if not paragraph:
            continue
        while len(paragraph) > CHUNK_CHARS:
            if current:
                chunks.append(current)
                current = ""
            chunks.append(paragraph[:CHUNK_CHARS])
            paragraph = paragraph[CHUNK_CHARS:]
        if current and len(current) + 2 + len(paragraph) > CHUNK_CHARS:
            chunks.append(current)
            current = ""
        current = f"{current}\n\n{paragraph}" if current else paragraph
    if current:
        chunks.append(current)
    return chunks


def _record(row: tuple[object, ...]) -> NoteRecord:
    return NoteRecord(
        id=UUID(str(row[0])),
        path=str(row[1]),
        title=str(row[2]),
        status=NoteStatus(str(row[3])),
        tainted=bool(row[4]),
        content_hash=str(row[5]),
        created=str(row[6]),
        updated=str(row[7]),
        deleted_at=None if row[8] is None else str(row[8]),
    )


_COLUMNS = "id, path, title, status, tainted, content_hash, created, updated, deleted_at"


def get_by_id(session: Session, note_id: UUID) -> NoteRecord | None:
    """Fetch one index row by id."""
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM notes WHERE id = :i"), {"i": str(note_id)}
    ).one_or_none()
    return None if row is None else _record(tuple(row))


def get_by_path(session: Session, path: str) -> NoteRecord | None:
    """Fetch one index row by vault-relative path."""
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM notes WHERE path = :p"), {"p": path}
    ).one_or_none()
    return None if row is None else _record(tuple(row))


def find_path_casefold(session: Session, path: str) -> NoteRecord | None:
    """Find a note whose path equals `path` ignoring case (Windows and macOS alias such paths)."""
    wanted = path.casefold()
    rows = session.execute(text(f"SELECT {_COLUMNS} FROM notes")).all()
    for row in rows:
        if str(row[1]).casefold() == wanted:
            return _record(tuple(row))
    return None


def list_all(session: Session) -> list[NoteRecord]:
    """All index rows ordered by id (stable for comparisons)."""
    rows = session.execute(text(f"SELECT {_COLUMNS} FROM notes ORDER BY id")).all()
    return [_record(tuple(r)) for r in rows]


def upsert(
    session: Session, rec: NoteRecord, body: str, meta: dict[str, Any] | None = None
) -> bool:
    """Write the notes row, FTS entry and chunks. Returns True when chunks were rewritten.

    With `meta` (the note's frontmatter) tags and source properties are refreshed as well.

    Chunks (and any embeddings on them) are only replaced when the chunk text changed.
    """
    session.execute(
        text(
            f"INSERT INTO notes ({_COLUMNS}) VALUES "
            "(:id, :path, :title, :status, :tainted, :hash, :created, :updated, :deleted) "
            "ON CONFLICT(id) DO UPDATE SET path=excluded.path, title=excluded.title, "
            "status=excluded.status, tainted=excluded.tainted, content_hash=excluded.content_hash, "
            "created=excluded.created, updated=excluded.updated, deleted_at=excluded.deleted_at"
        ),
        {
            "id": str(rec.id),
            "path": rec.path,
            "title": rec.title,
            "status": rec.status.value,
            "tainted": int(rec.tainted),
            "hash": rec.content_hash,
            "created": rec.created,
            "updated": rec.updated,
            "deleted": rec.deleted_at,
        },
    )
    set_fts(session, rec, body)
    if meta is not None:
        note_props.sync_from_meta(session, rec.id, meta)
    return _replace_chunks(session, rec.id, chunk_text(body))


def set_fts(session: Session, rec: NoteRecord, body: str) -> None:
    """Refresh the FTS entry; trashed notes are not searchable."""
    session.execute(text("DELETE FROM notes_fts WHERE note_id = :i"), {"i": str(rec.id)})
    if rec.deleted_at is None:
        session.execute(
            text("INSERT INTO notes_fts (note_id, title, body) VALUES (:i, :t, :b)"),
            {"i": str(rec.id), "t": fold(rec.title), "b": fold(body)},
        )


def _replace_chunks(session: Session, note_id: UUID, chunks: list[str]) -> bool:
    existing = [
        str(r[0])
        for r in session.execute(
            text("SELECT text FROM chunks WHERE note_id = :i ORDER BY ord"), {"i": str(note_id)}
        )
    ]
    if existing == chunks:
        return False
    session.execute(text("DELETE FROM chunks WHERE note_id = :i"), {"i": str(note_id)})
    for ord_, chunk in enumerate(chunks):
        session.execute(
            text("INSERT INTO chunks (note_id, ord, text) VALUES (:i, :o, :t)"),
            {"i": str(note_id), "o": ord_, "t": chunk},
        )
    return True


def delete(session: Session, note_id: UUID) -> None:
    """Remove a note from the index entirely (chunks cascade)."""
    session.execute(text("DELETE FROM notes_fts WHERE note_id = :i"), {"i": str(note_id)})
    session.execute(text("DELETE FROM notes WHERE id = :i"), {"i": str(note_id)})
