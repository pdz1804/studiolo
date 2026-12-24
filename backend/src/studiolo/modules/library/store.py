"""Shared reads and write helpers of the Library module (SQL over the notes index)."""

import re
import unicodedata
from typing import Any
from uuid import UUID

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import NoteSummary, SnapshotSummary
from studiolo.contracts.notes import NoteRecord, NoteStatus
from studiolo.kernel import ActionContext
from studiolo.storage import note_index, note_props
from studiolo.storage.search import fold

SNIPPET_CHARS = 220
MAX_SLUG = 60


def slugify(value: str) -> str:
    """ASCII, lowercase, hyphenated; Vietnamese diacritics and the d-stroke are folded away."""
    folded = unicodedata.normalize("NFKD", fold(value))
    ascii_only = "".join(c for c in folded if not unicodedata.combining(c))
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only.lower()).strip("-")[:MAX_SLUG].strip("-")
    return slug or "note"


def snippet_of(chunk: str | None) -> str:
    """First characters of a note's first chunk, whitespace collapsed, heading marks dropped."""
    if not chunk:
        return ""
    flat = re.sub(r"\s+", " ", re.sub(r"^#+\s*", "", chunk, flags=re.MULTILINE)).strip()
    return flat if len(flat) <= SNIPPET_CHARS else flat[: SNIPPET_CHARS - 1].rstrip() + "…"


def summaries(session: Session, ids: list[str]) -> dict[str, NoteSummary]:
    """Build list-row summaries for the given note ids (one query for notes, one for tags)."""
    if not ids:
        return {}
    rows = session.execute(
        text(
            "SELECT n.id, n.path, n.title, n.status, n.tainted, n.created, n.updated, "
            "p.collection_id, p.source_url, p.author, p.import_hash, "
            "(SELECT c.text FROM chunks c WHERE c.note_id = n.id AND c.ord = 0) "
            "FROM notes n LEFT JOIN note_props p ON p.note_id = n.id WHERE n.id IN :ids"
        ).bindparams(bindparam("ids", expanding=True)),
        {"ids": ids},
    ).all()
    tags: dict[str, list[str]] = {}
    for note_id, tag in session.execute(
        text("SELECT note_id, tag FROM note_tags WHERE note_id IN :ids ORDER BY tag").bindparams(
            bindparam("ids", expanding=True)
        ),
        {"ids": ids},
    ):
        tags.setdefault(str(note_id), []).append(str(tag))
    return {
        str(r[0]): NoteSummary(
            id=UUID(str(r[0])), path=str(r[1]), title=str(r[2]), status=NoteStatus(str(r[3])),
            tainted=bool(r[4]),
            writer=note_props.writer_of(
                None if r[9] is None else str(r[9]), r[10] is not None
            ),
            tags=tags.get(str(r[0]), []), created=str(r[5]), updated=str(r[6]),
            collection_id=None if r[7] is None else UUID(str(r[7])),
            source_url=None if r[8] is None else str(r[8]),
            snippet=snippet_of(None if r[11] is None else str(r[11])),
        )
        for r in rows
    }  # fmt: skip


def summary(session: Session, note_id: UUID) -> NoteSummary:
    """One note's summary, or NOT_FOUND."""
    found = summaries(session, [str(note_id)]).get(str(note_id))
    if found is None:
        raise AppError(ErrorCode.NOT_FOUND, "note not found")
    return found


def live_note(session: Session, note_id: UUID) -> NoteRecord:
    """Return an indexed note that is not in the trash, or raise NOT_FOUND."""
    rec = note_index.get_by_id(session, note_id)
    if rec is None or rec.deleted_at is not None:
        raise AppError(ErrorCode.NOT_FOUND, "note not found")
    return rec


def collection_name(session: Session, collection_id: UUID) -> str:
    """Name of a live collection, or NOT_FOUND (a trashed collection cannot receive notes)."""
    row = session.execute(
        text("SELECT name FROM collections WHERE id = :i AND deleted_at IS NULL"),
        {"i": str(collection_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "collection not found")
    return str(row[0])


def free_note_path(session: Session, ctx: ActionContext, title: str) -> str:
    """Pick a vault path `notes/<slug>.md` that nothing uses yet (paths never encode filing)."""
    stem = slugify(title)
    prefix = "notes/"
    for attempt in range(1, 1000):
        name = stem if attempt == 1 else f"{stem}-{attempt}"
        try:
            rel, absolute = ctx.kernel.vault.resolve(f"{prefix}{name}.md")
        except AppError:  # a reserved Windows name such as "con"
            name = f"{name}-note"
            rel, absolute = ctx.kernel.vault.resolve(f"{prefix}{name}.md")
        if note_index.find_path_casefold(session, rel) is None and not absolute.exists():
            return rel
    raise AppError(ErrorCode.CONFLICT, "could not find a free file name for this note")


def write_note(
    ctx: ActionContext,
    *,
    title: str,
    body: str,
    tags: list[str] | None,
    author: str,
    questions: list[str] | None = None,
    path: str | None = None,
    collection_id: UUID | None = None,
    set_collection: bool = False,
    extra: dict[str, Any] | None = None,
    status: NoteStatus = NoteStatus.ACCEPTED,
    tainted: bool = False,
    expected_hash: str | None = None,
    reason: str | None = None,
) -> NoteRecord:
    """Create (no `path`) or update a note through the vault write service, then index it.

    Tags are normalized. Embeddings are filled after commit by the embedding worker, never here.
    """
    target = path or free_note_path(ctx.session, ctx, title)
    meta_extra: dict[str, Any] = dict(extra or {})
    if set_collection or path is None:
        # The vault is the source of truth: the collection is a name in the frontmatter, and the
        # index row follows it (a reindex rebuilds membership from the files).
        meta_extra["collection"] = (
            collection_name(ctx.session, collection_id) if collection_id else None
        )
    if tags is not None:
        meta_extra["tags"] = note_props.normalize_tags(tags) or None
    if questions is not None:
        meta_extra["questions"] = note_props.normalize_questions(questions) or None
    rec = ctx.kernel.vault.write_note(
        ctx.uow, path=target, title=title, body=body, status=status, tainted=tainted,
        expected_hash=expected_hash, extra=meta_extra, author=author, reason=reason,
    )  # fmt: skip
    return rec


def snapshot_summary(session: Session, snapshot_id: str | None) -> SnapshotSummary | None:
    """Return the snapshot a note came from, when it still exists."""
    if snapshot_id is None:
        return None
    row = session.execute(
        text(
            "SELECT id, url, final_url, title, attribution, sha256, fetched_at, untrusted "
            "FROM source_snapshots WHERE id = :i"
        ),
        {"i": snapshot_id},
    ).first()
    if row is None:
        return None
    return SnapshotSummary(
        id=UUID(str(row[0])), url=str(row[1]), final_url=row[2], title=row[3],
        attribution=row[4], sha256=row[5], fetched_at=row[6], untrusted=bool(row[7]),
    )  # fmt: skip
