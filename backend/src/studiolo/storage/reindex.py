"""Deterministic rebuild of the notes index from the vault files."""

from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id
from studiolo.contracts.notes import IdReassignment, NoteRecord, NoteStatus, ReindexReport
from studiolo.storage import frontmatter, note_index
from studiolo.storage.uow import UnitOfWork
from studiolo.storage.vault import TRASH_DIR, VaultService, first_heading

# Without `force`, a reindex that would drop more than this share of the index is refused.
MAX_REMOVED_SHARE = 0.5


def iter_note_files(root: Path) -> list[Path]:
    """List notes in stable order; dot-directories (.git, .obsidian) are skipped except .trash."""
    found: list[Path] = []
    for path in sorted(root.rglob("*.md")):
        parts = path.relative_to(root).parts
        hidden_dir = any(p.startswith(".") and p != TRASH_DIR for p in parts[:-1])
        if hidden_dir or parts[-1].startswith("."):
            continue
        found.append(path)
    return found


def _mtime_iso(path: Path) -> str:
    stamp = datetime.fromtimestamp(path.stat().st_mtime, UTC)
    return stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class _Entry:
    """One parsed vault file awaiting an index decision."""

    path: Path
    rel: str
    meta: dict[str, Any]
    body: str
    data: bytes
    note_id: str | None


def _parse_entries(vault: VaultService) -> tuple[list[_Entry], list[str]]:
    entries: list[_Entry] = []
    skipped: list[str] = []
    for path in iter_note_files(vault.root):
        rel = path.relative_to(vault.root).as_posix()
        data = path.read_bytes()
        try:
            meta, body = frontmatter.parse(data.decode("utf-8"))
            note_id = str(UUID(str(meta["id"]))) if "id" in meta else None
        except (AppError, ValueError, UnicodeDecodeError):
            skipped.append(rel)
            continue
        entries.append(_Entry(path, rel, meta, body, data, note_id))
    return entries, skipped


def _duplicate_losers(entries: list[_Entry], existing: dict[str, NoteRecord]) -> set[str]:
    """Pick which file keeps a duplicated id: the path already indexed for it, else the first."""
    by_id: dict[str, list[_Entry]] = {}
    for entry in entries:
        if entry.note_id is not None:
            by_id.setdefault(entry.note_id, []).append(entry)
    losers: set[str] = set()
    for note_id, group in by_id.items():
        if len(group) < 2:
            continue
        known = existing.get(note_id)
        winner = next((e for e in group if known and e.rel == known.path), group[0])
        losers.update(e.rel for e in group if e is not winner)
    return losers


def _give_missing_id(uow: UnitOfWork, vault: VaultService, entry: _Entry) -> None:
    """Insert id (and missing created/updated) into an id-less file, touching nothing else.

    Timestamps are frozen from the file's mtime so later runs stay deterministic. The write is
    verified against the bytes we read, so a concurrent edit aborts instead of being clobbered.
    """
    stamp = _mtime_iso(entry.path)
    keys = {"id": str(new_id())}
    for key in ("created", "updated"):
        if key not in entry.meta:
            keys[key] = stamp
    data = frontmatter.inject_keys(entry.data, keys)
    uow.stage_write(entry.path, data, verify_prior=True, prior=entry.data)
    vault.markers.expect(entry.path, frontmatter.content_hash(data))
    entry.meta, entry.body = frontmatter.parse(data.decode("utf-8"))
    entry.data, entry.note_id = data, keys["id"]


def _reassign_id(uow: UnitOfWork, vault: VaultService, entry: _Entry) -> IdReassignment | None:
    """Give a copied note a fresh id by rewriting only its `id:` line; None when it cannot be."""
    old, fresh = str(entry.meta["id"]), str(new_id())
    data = frontmatter.replace_id(entry.data, old, fresh)
    if data is None:
        return None
    uow.stage_write(entry.path, data, verify_prior=True, prior=entry.data)
    vault.markers.expect(entry.path, frontmatter.content_hash(data))
    entry.meta, entry.body = frontmatter.parse(data.decode("utf-8"))
    entry.data, entry.note_id = data, fresh
    return IdReassignment(path=entry.rel, old_id=old, new_id=fresh)


def _record(entry: _Entry, old: NoteRecord | None) -> NoteRecord:
    """Build the index row. Missing timestamps reuse the indexed ones, else the file's mtime."""
    meta, digest = entry.meta, frontmatter.content_hash(entry.data)
    status = str(meta.get("status", "draft"))
    in_trash = entry.rel.startswith(f"{TRASH_DIR}/")
    same_bytes = old is not None and old.content_hash == digest
    created = meta.get("created") or (old.created if old else None) or _mtime_iso(entry.path)
    updated = (
        meta.get("updated")
        or (old.updated if old is not None and same_bytes else None)
        or _mtime_iso(entry.path)
    )
    # Anything under .trash/ is a deleted note, whether or not its frontmatter says when.
    trashed_at = (meta.get("trashed_at") or _mtime_iso(entry.path)) if in_trash else None
    return NoteRecord(
        id=UUID(str(entry.note_id)),
        path=entry.rel,
        title=str(meta.get("title") or first_heading(entry.body) or entry.path.stem),
        status=NoteStatus(status) if status in NoteStatus else NoteStatus.DRAFT,
        tainted=bool(meta.get("tainted", False)),
        content_hash=digest,
        created=str(created),
        updated=str(updated),
        deleted_at=None if trashed_at is None else str(trashed_at),
    )


def _refuse_if_destructive(
    vault: VaultService, existing: int, kept: int, removed: int, force: bool
) -> None:
    if force or existing == 0:
        return
    if not vault.root.is_dir() or kept == 0:
        raise AppError(
            ErrorCode.REINDEX_REFUSED,
            "the vault is missing or has no notes; refusing to empty the index (use force)",
        )
    if removed / existing > MAX_REMOVED_SHARE:
        raise AppError(
            ErrorCode.REINDEX_REFUSED,
            f"reindex would drop {removed} of {existing} indexed notes (use force to proceed)",
        )


def reindex(vault: VaultService, uow: UnitOfWork, *, force: bool = False) -> ReindexReport:
    """Make notes, notes_fts and chunk text mirror the vault; the files always win.

    Files that already carry a unique id are never rewritten. Id-less files get the missing keys
    inserted textually. A copied file whose id is taken keeps its content but gets a fresh id,
    written into its `id:` line only and listed in the report; the path already indexed for an id
    keeps it. (A file whose id line cannot be rewritten textually is skipped and reported.)

    Without `force`, an empty vault or a drop of more than half of the index is refused, which
    protects against an unmounted or wrong vault directory.
    """
    existing = {str(r.id): r for r in note_index.list_all(uow.session)}
    entries, skipped = _parse_entries(vault)
    losers = _duplicate_losers(entries, existing)
    reassigned: list[IdReassignment] = []
    unfixable: set[str] = set()
    for entry in (e for e in entries if e.rel in losers):
        moved = _reassign_id(uow, vault, entry)
        if moved is None:
            unfixable.add(entry.rel)
            skipped.append(entry.rel)
        else:
            reassigned.append(moved)
    entries = [e for e in entries if e.rel not in unfixable]
    for entry in entries:
        if entry.note_id is None:
            _give_missing_id(uow, vault, entry)
    prepared = [(_record(e, existing.get(str(e.note_id))), e.body, e.meta) for e in entries]

    seen = {str(rec.id) for rec, _, _ in prepared}
    removed_ids = [i for i in existing if i not in seen]
    _refuse_if_destructive(vault, len(existing), len(prepared), len(removed_ids), force)
    # Removed rows go first so a path they held can be taken by a note that moved onto it.
    for note_id in removed_ids:
        note_index.delete(uow.session, UUID(note_id))
    # Park moving rows on a unique temporary path so swaps (a<->b) cannot hit the UNIQUE index.
    for rec, _, _ in prepared:
        old = existing.get(str(rec.id))
        if old is not None and old.path != rec.path:
            uow.session.execute(
                text("UPDATE notes SET path = :tmp WHERE id = :i"),
                {"tmp": f"?moving/{rec.id}", "i": str(rec.id)},
            )
    added = updated = unchanged = 0
    for rec, body, meta in prepared:
        old = existing.get(str(rec.id))
        if old is None:
            added += 1
        elif old == rec:
            unchanged += 1
        else:
            updated += 1
        note_index.upsert(uow.session, rec, body, meta)
    return ReindexReport(
        added=added, updated=updated, unchanged=unchanged, removed=len(removed_ids),
        skipped=skipped, reassigned=reassigned,
    )  # fmt: skip
