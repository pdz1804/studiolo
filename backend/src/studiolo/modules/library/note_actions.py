"""Note actions: list, get, create, update, duplicate, delete to Trash, restore."""

import json
from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import (
    IdInput,
    LinkedTask,
    NoteCreateInput,
    NoteDetail,
    NoteRestoreVersionInput,
    NotesListInput,
    NotesListOutput,
    NoteSummary,
    NoteUpdateInput,
    NoteVersionInfo,
    PurgedOutput,
    TrashedOutput,
)
from studiolo.contracts.notes import NoteRecord
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.library import store
from studiolo.storage import note_versions
from studiolo.storage.search import match_query

HUMAN = frozenset({Surface.UI, Surface.CLI})
READERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
# Whitelist: the sort key is interpolated into SQL, so it never comes from the request verbatim.
_SORT_SQL = {
    "updated": "n.updated",
    "created": "n.created",
    "title": "n.title COLLATE NOCASE",
}


NO_MATCH_HINT = (
    "No note contains these words. It may be written in another language or with other words: "
    "call library_notes_list again without q and choose the note by its title."
)


def list_notes(ctx: ActionContext, data: NotesListInput) -> NotesListOutput:
    """Return a filtered, searched and sorted page of live notes."""
    where: list[str] = ["n.deleted_at IS NULL"]
    params: dict[str, str] = {}
    if data.collection_id is not None:
        where.append("p.collection_id = :collection")
        params["collection"] = str(data.collection_id)
    if data.unfiled:
        where.append("p.collection_id IS NULL")
    if data.tag:
        where.append("EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id AND t.tag = :tag)")
        params["tag"] = data.tag.strip().lstrip("#").lower()
    if data.status is not None:
        where.append("n.status = :status")
        params["status"] = data.status.value
    if data.q:
        expr = match_query(data.q)
        if expr is None:
            return NotesListOutput(notes=[], total=0, hint=NO_MATCH_HINT)
        where.append("n.id IN (SELECT note_id FROM notes_fts WHERE notes_fts MATCH :match)")
        params["match"] = expr
    clause = " AND ".join(where)
    source = "FROM notes n LEFT JOIN note_props p ON p.note_id = n.id"
    total = ctx.session.execute(text(f"SELECT COUNT(*) {source} WHERE {clause}"), params).scalar()
    order = f"{_SORT_SQL[data.sort]} {'ASC' if data.direction == 'asc' else 'DESC'}, n.id"
    ids = ctx.session.execute(
        text(f"SELECT n.id {source} WHERE {clause} ORDER BY {order} LIMIT :limit OFFSET :offset"),
        {**params, "limit": data.limit, "offset": data.offset},
    ).all()
    found = store.summaries(ctx.session, [str(r[0]) for r in ids])
    hint = NO_MATCH_HINT if data.q and not total else None
    return NotesListOutput(notes=[found[str(r[0])] for r in ids], total=int(total or 0), hint=hint)


def note_detail(
    ctx: ActionContext, note_id: UUID, written: tuple[NoteRecord, str] | None = None
) -> NoteDetail:
    """Every field of a note (live or trashed): body, source, history, dates, author.

    Right after a write in the same action the file is only staged, so callers pass what they
    just wrote as `written` instead of reading the file back.
    """
    rec, body = written or ctx.kernel.vault.read_note(ctx.uow, note_id)
    base = store.summary(ctx.session, note_id)
    props = ctx.session.execute(
        text("SELECT snapshot_id, author FROM note_props WHERE note_id = :i"), {"i": str(note_id)}
    ).first()
    history = note_versions.list_versions(ctx.session, note_id)
    # Read-only join over the Board's tables: the relation is stored once, on the task side.
    linked = ctx.session.execute(
        text(
            "SELECT t.id, t.seq, t.title, t.col FROM task_notes l JOIN tasks t ON t.id = l.task_id "
            "WHERE l.note_id = :i AND t.deleted_at IS NULL ORDER BY t.seq"
        ),
        {"i": str(note_id)},
    ).all()
    return NoteDetail(
        **base.model_dump(), body=body, content_hash=rec.content_hash,
        author=None if props is None or props[1] is None else str(props[1]),
        deleted_at=rec.deleted_at,
        source=store.snapshot_summary(ctx.session, None if props is None else props[0]),
        history=[NoteVersionInfo(**vars(v)) for v in history],
        linked_tasks=[
            LinkedTask(
                id=UUID(str(r[0])), ref=f"T-{int(r[1]):04d}", title=str(r[2]), column=str(r[3])
            )
            for r in linked
        ],
    )  # fmt: skip


def restore_note(ctx: ActionContext, note_id: UUID) -> NoteSummary:
    """Bring a trashed note back to its original path with the same id."""
    ctx.kernel.vault.restore_note(ctx.uow, note_id)
    return store.summary(ctx.session, note_id)


def register(registry: ActionRegistry) -> None:
    """Register the note actions."""

    @registry.action(
        name="library.notes.list", input=NotesListInput, output=NotesListOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def notes_list(ctx: ActionContext, data: NotesListInput) -> NotesListOutput:
        """List notes with filter (collection, tag, status), text search and sort."""
        return list_notes(ctx, data)

    @registry.action(
        name="library.notes.get", input=IdInput, output=NoteDetail,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def notes_get(ctx: ActionContext, data: IdInput) -> NoteDetail:
        """Open one note with all its fields, source, linked tasks and history."""
        detail = note_detail(ctx, data.id)
        if detail.deleted_at is not None and ctx.caller.outside_principal:
            # Agents and MCP clients only ever see live notes; the owner may open the trash.
            raise AppError(ErrorCode.NOT_FOUND, "note not found")
        return detail

    @registry.action(
        name="library.notes.create", input=NoteCreateInput, output=NoteDetail,
        permission=Permission.WRITE, surfaces=HUMAN | {Surface.MCP},
    )  # fmt: skip
    def notes_create(ctx: ActionContext, data: NoteCreateInput) -> NoteDetail:
        """Write a new accepted note into the vault."""
        # Who wrote it is the caller, never a literal: an approved MCP note keeps author "mcp" and
        # stays untrusted for later agents even after the owner approved the write.
        author = ctx.caller.actor if ctx.caller.outside_principal else "user"
        rec = store.write_note(
            ctx, title=data.title.strip(), body=data.body, tags=data.tags, author=author,
            collection_id=data.collection_id, extra={"author": author},
            tainted=ctx.caller.outside_principal or ctx.caller.tainted,
        )  # fmt: skip
        return note_detail(ctx, rec.id, (rec, data.body))

    @registry.action(
        name="library.notes.update", input=NoteUpdateInput, output=NoteDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def notes_update(ctx: ActionContext, data: NoteUpdateInput) -> NoteDetail:
        """Edit a note; refused with CONFLICT when `expected_hash` is stale."""
        rec = store.live_note(ctx.session, data.id)
        _, old_body = ctx.kernel.vault.read_note(ctx.uow, data.id)
        new_body = old_body if data.body is None else data.body
        saved = store.write_note(
            ctx,
            title=rec.title if data.title is None else data.title.strip(),
            body=new_body,
            tags=data.tags, author="user", path=rec.path, tainted=rec.tainted,
            status=rec.status, expected_hash=data.expected_hash,
            collection_id=data.collection_id,
            set_collection="collection_id" in data.model_fields_set,
        )  # fmt: skip
        return note_detail(ctx, data.id, (saved, new_body))

    @registry.action(
        name="library.notes.restore_version", input=NoteRestoreVersionInput, output=NoteDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def notes_restore_version(ctx: ActionContext, data: NoteRestoreVersionInput) -> NoteDetail:
        """Make an earlier version current again; it is saved as a new version, never rewritten."""
        rec = store.live_note(ctx.session, data.id)
        title, body = note_versions.get_version(ctx.session, data.id, data.version)
        saved = store.write_note(
            ctx, title=title, body=body, tags=None, author="user", path=rec.path,
            tainted=rec.tainted, status=rec.status, expected_hash=data.expected_hash,
            reason=f"restored from v{data.version}",
        )  # fmt: skip
        return note_detail(ctx, data.id, (saved, body))

    @registry.action(
        name="library.notes.duplicate", input=IdInput, output=NoteDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def notes_duplicate(ctx: ActionContext, data: IdInput) -> NoteDetail:
        """Copy a note into a new note with a fresh id."""
        rec = store.live_note(ctx.session, data.id)
        original = note_detail(ctx, data.id)
        stored = ctx.session.execute(
            text("SELECT questions_json FROM note_props WHERE note_id = :i"),
            {"i": str(data.id)},
        ).first()
        questions = None if stored is None or stored[0] is None else json.loads(str(stored[0]))
        copy = store.write_note(
            ctx, title=f"{rec.title} (copy)", body=original.body, tags=original.tags,
            questions=questions,
            author="user", collection_id=original.collection_id, tainted=rec.tainted,
            status=rec.status, extra={
                "author": "user", "source_url": original.source_url,
                "snapshot_id": None if original.source is None else str(original.source.id),
            },
        )  # fmt: skip
        return note_detail(ctx, copy.id, (copy, original.body))

    @registry.action(
        name="library.notes.delete", input=IdInput, output=TrashedOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def notes_delete(ctx: ActionContext, data: IdInput) -> TrashedOutput:
        """Move a note to Trash (its file goes to `.trash/`); restore undoes it."""
        trashed = ctx.kernel.vault.trash_note(ctx.uow, data.id)
        assert trashed.deleted_at is not None
        return TrashedOutput(kind="note", id=data.id, deleted_at=trashed.deleted_at)

    @registry.action(
        name="library.notes.purge", input=IdInput, output=PurgedOutput,
        permission=Permission.DANGEROUS, surfaces=HUMAN,
    )  # fmt: skip
    def notes_purge(ctx: ActionContext, data: IdInput) -> PurgedOutput:
        """Delete a trashed note forever (its file, history and index rows)."""
        ctx.kernel.vault.purge_note(ctx.uow, data.id)
        return PurgedOutput(kind="note", id=data.id)

    @registry.action(
        name="library.notes.restore", input=IdInput, output=NoteSummary,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def notes_restore(ctx: ActionContext, data: IdInput) -> NoteSummary:
        """Restore a trashed note."""
        return restore_note(ctx, data.id)
