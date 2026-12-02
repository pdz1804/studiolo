"""Collection actions: list, create, update, delete to Trash, restore.

A note's collection is the `collection: <name>` key in its frontmatter (the vault is the source of
truth; a reindex rebuilds collections and membership from it). Rename, delete and restore therefore
rewrite the affected notes through the vault service in the same transaction. Deleting strips the
key and remembers the members in SQLite; restoring re-adds it for those not filed elsewhere since.
"""

from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.library import (
    CollectionCreateInput,
    CollectionRecord,
    CollectionsListOutput,
    CollectionUpdateInput,
    Empty,
    IdInput,
    TrashedOutput,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})
READERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
_COLUMNS = (
    "c.id, c.name, c.description, c.created, c.updated, c.deleted_at, "
    "(SELECT COUNT(*) FROM note_props p JOIN notes n ON n.id = p.note_id "
    "WHERE p.collection_id = c.id AND n.deleted_at IS NULL)"
)


def _record(row: tuple[object, ...]) -> CollectionRecord:
    return CollectionRecord(
        id=UUID(str(row[0])), name=str(row[1]), description=str(row[2]), created=str(row[3]),
        updated=str(row[4]), deleted_at=None if row[5] is None else str(row[5]),
        note_count=int(str(row[6])),
    )  # fmt: skip


def get_collection(
    session: Session, collection_id: UUID, *, trashed: bool = False
) -> CollectionRecord:
    """Load a live (or, with `trashed`, a deleted) collection, or NOT_FOUND."""
    cond = "IS NOT NULL" if trashed else "IS NULL"
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM collections c WHERE c.id = :i AND c.deleted_at {cond}"),
        {"i": str(collection_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "collection not found")
    return _record(tuple(row))


def _ensure_name_free(session: Session, name: str, ignore: UUID | None = None) -> None:
    row = session.execute(
        text(
            "SELECT id FROM collections WHERE name = :n COLLATE NOCASE AND deleted_at IS NULL "
            "AND id IS NOT :me"
        ),
        {"n": name, "me": None if ignore is None else str(ignore)},
    ).first()
    if row is not None:
        raise AppError(ErrorCode.CONFLICT, f"a collection named {name!r} already exists")


def _member_ids(ctx: ActionContext, collection_id: UUID) -> list[UUID]:
    rows = ctx.session.execute(
        text("SELECT note_id FROM note_props WHERE collection_id = :c ORDER BY note_id"),
        {"c": str(collection_id)},
    ).all()
    return [UUID(str(r[0])) for r in rows]


def restore_collection(ctx: ActionContext, collection_id: UUID) -> CollectionRecord:
    """Bring a collection back and re-file the notes it held (shared by Trash and Undo)."""
    held = get_collection(ctx.session, collection_id, trashed=True)
    _ensure_name_free(ctx.session, held.name)
    key = str(collection_id)
    ctx.session.execute(
        text("UPDATE collections SET deleted_at = NULL, updated = :u WHERE id = :i"),
        {"u": utc_now_iso(), "i": key},
    )
    members = ctx.session.execute(
        text(
            "SELECT m.note_id FROM collection_trashed_members m "
            "LEFT JOIN note_props p ON p.note_id = m.note_id "
            "WHERE m.collection_id = :c AND p.collection_id IS NULL"
        ),
        {"c": key},
    ).all()
    for (note_id,) in members:  # the collection is live again, so the name resolves to it
        ctx.kernel.vault.update_meta(ctx.uow, UUID(str(note_id)), {"collection": held.name})
    ctx.session.execute(
        text("DELETE FROM collection_trashed_members WHERE collection_id = :c"), {"c": key}
    )
    ctx.emit("collection.restored", {"id": key})
    return get_collection(ctx.session, collection_id)


def purge_collection(ctx: ActionContext, collection_id: UUID) -> None:
    """Delete a trashed collection for good (its notes were unfiled when it was trashed)."""
    get_collection(ctx.session, collection_id, trashed=True)
    ctx.session.execute(text("DELETE FROM collections WHERE id = :i"), {"i": str(collection_id)})
    ctx.emit("collection.purged", {"id": str(collection_id)})


def register(registry: ActionRegistry) -> None:
    """Register the collection actions."""

    @registry.action(
        name="library.collections.list", input=Empty, output=CollectionsListOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def list_collections(ctx: ActionContext, _: Empty) -> CollectionsListOutput:
        """List live collections with their note counts."""
        rows = ctx.session.execute(
            text(f"SELECT {_COLUMNS} FROM collections c WHERE c.deleted_at IS NULL "
                 "ORDER BY c.name COLLATE NOCASE")
        ).all()  # fmt: skip
        unfiled = ctx.session.execute(
            text(
                "SELECT COUNT(*) FROM notes n LEFT JOIN note_props p ON p.note_id = n.id "
                "WHERE n.deleted_at IS NULL AND p.collection_id IS NULL"
            )
        ).scalar()
        return CollectionsListOutput(
            collections=[_record(tuple(r)) for r in rows], unfiled_count=int(unfiled or 0)
        )

    @registry.action(
        name="library.collections.create", input=CollectionCreateInput, output=CollectionRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def create_collection(ctx: ActionContext, data: CollectionCreateInput) -> CollectionRecord:
        """Create a collection."""
        name = data.name.strip()
        if not name:
            raise AppError(ErrorCode.INVALID_INPUT, "name must not be blank")
        _ensure_name_free(ctx.session, name)
        collection_id, now = new_id(), utc_now_iso()
        ctx.session.execute(
            text("INSERT INTO collections (id, name, description, created, updated) "
                 "VALUES (:i, :n, :d, :c, :c)"),
            {"i": str(collection_id), "n": name, "d": data.description, "c": now},
        )  # fmt: skip
        ctx.emit("collection.created", {"id": str(collection_id)})
        return get_collection(ctx.session, collection_id)

    @registry.action(
        name="library.collections.update", input=CollectionUpdateInput, output=CollectionRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def update_collection(ctx: ActionContext, data: CollectionUpdateInput) -> CollectionRecord:
        """Rename and/or describe a collection."""
        current = get_collection(ctx.session, data.id)
        name = current.name if data.name is None else data.name.strip()
        if not name:
            raise AppError(ErrorCode.INVALID_INPUT, "name must not be blank")
        _ensure_name_free(ctx.session, name, ignore=data.id)
        description = current.description if data.description is None else data.description
        ctx.session.execute(
            text("UPDATE collections SET name = :n, description = :d, updated = :u WHERE id = :i"),
            {"n": name, "d": description, "u": utc_now_iso(), "i": str(data.id)},
        )
        if name != current.name:
            for note_id in _member_ids(ctx, data.id):  # the files carry the name
                ctx.kernel.vault.update_meta(ctx.uow, note_id, {"collection": name})
        ctx.emit("collection.updated", {"id": str(data.id)})
        return get_collection(ctx.session, data.id)

    @registry.action(
        name="library.collections.delete", input=IdInput, output=TrashedOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def delete_collection(ctx: ActionContext, data: IdInput) -> TrashedOutput:
        """Move a collection to Trash; its notes become unfiled until it is restored."""
        get_collection(ctx.session, data.id)
        key, now = str(data.id), utc_now_iso()
        members = _member_ids(ctx, data.id)
        ctx.session.execute(
            text("INSERT OR IGNORE INTO collection_trashed_members (collection_id, note_id) "
                 "SELECT collection_id, note_id FROM note_props WHERE collection_id = :c"),
            {"c": key},
        )  # fmt: skip
        ctx.session.execute(
            text("UPDATE collections SET deleted_at = :d, updated = :d WHERE id = :i"),
            {"d": now, "i": key},
        )
        for note_id in members:  # strip the key; the index follows the file
            ctx.kernel.vault.update_meta(ctx.uow, note_id, {"collection": None})
        ctx.emit("collection.trashed", {"id": key})
        return TrashedOutput(kind="collection", id=data.id, deleted_at=now)

    @registry.action(
        name="library.collections.restore", input=IdInput, output=CollectionRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def restore(ctx: ActionContext, data: IdInput) -> CollectionRecord:
        """Restore a trashed collection and re-file its notes."""
        return restore_collection(ctx, data.id)
