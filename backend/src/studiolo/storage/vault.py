"""The vault write service: the only code that writes note files (AGENTS.md rule 6).

Every write stages a temp file, updates the index and outbox in the open transaction, and lets
the unit of work rename + commit (see `uow.py` for the ordering and its failure modes).
"""

import re
import threading
import time
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import UUID

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.notes import NoteRecord, NoteStatus
from studiolo.storage import frontmatter, note_index, note_versions
from studiolo.storage.outbox import enqueue
from studiolo.storage.uow import UnitOfWork

TRASH_DIR = ".trash"
_UNSAFE_CHARS = re.compile(r'[:<>"|?*\x00-\x1f]')
_RESERVED_NAME = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$", re.IGNORECASE)
MARKER_TTL_SECONDS = 10.0


class OriginMarkers:
    """Remembers (path, hash) of our own writes so a file watcher can ignore them."""

    def __init__(self) -> None:
        """Start with no markers."""
        self._marks: dict[Path, tuple[str, float]] = {}
        self._lock = threading.Lock()

    def expect(self, path: Path, digest: str) -> None:
        """Record that we are about to write `path` with content hash `digest`."""
        with self._lock:
            self._marks[path] = (digest, time.monotonic() + MARKER_TTL_SECONDS)

    def is_self_write(self, path: Path) -> bool:
        """Return True when `path` still holds exactly what we last wrote (within the TTL)."""
        with self._lock:
            mark = self._marks.get(path)
            if mark is None or mark[1] < time.monotonic():
                self._marks.pop(path, None)
                return False
        try:
            return frontmatter.content_hash(path.read_bytes()) == mark[0]
        except OSError:
            return False

    def external_changes(self, paths: list[Path]) -> list[Path]:
        """Filter watcher paths down to changes that did not come from this service."""
        return [p for p in paths if not self.is_self_write(p)]


def first_heading(body: str) -> str | None:
    """Text of the first Markdown H1, if any."""
    for line in body.splitlines():
        if line.startswith("# "):
            return line[2:].strip() or None
    return None


class VaultService:
    """Writes, trashes and restores notes; keeps the SQLite index in step."""

    def __init__(self, vault_dir: Path, markers: OriginMarkers | None = None) -> None:
        """Bind to a vault directory (created if missing)."""
        self.root = vault_dir
        self.root.mkdir(parents=True, exist_ok=True)
        self.markers = markers or OriginMarkers()

    def resolve(self, rel_path: str) -> tuple[str, Path]:
        """Validate a vault-relative note path; returns (posix path, absolute path)."""
        pure = PurePosixPath(rel_path.replace("\\", "/"))
        bad = (
            pure.is_absolute()
            or not pure.parts
            or ".." in pure.parts
            or any(part.startswith(".") for part in pure.parts)
            or pure.suffix != ".md"
            # Legal on Linux but broken or aliased on Windows (ADS, devices, trailing dot).
            or any(
                _UNSAFE_CHARS.search(part)
                or _RESERVED_NAME.match(part)
                or part.endswith((" ", "."))
                for part in pure.parts
            )
        )
        if bad:
            raise AppError(ErrorCode.INVALID_PATH, f"not a valid note path: {rel_path!r}")
        absolute = (self.root / pure).resolve()
        if not absolute.is_relative_to(self.root.resolve()):
            raise AppError(ErrorCode.INVALID_PATH, f"path escapes the vault: {rel_path!r}")
        return pure.as_posix(), self.root / pure

    def write_note(
        self,
        uow: UnitOfWork,
        *,
        path: str,
        title: str,
        body: str,
        status: NoteStatus = NoteStatus.DRAFT,
        tainted: bool = False,
        note_id: UUID | None = None,
        expected_hash: str | None = None,
        extra: dict[str, Any] | None = None,
        author: str = "user",
        reason: str | None = None,
    ) -> NoteRecord:
        """Create or update the note at `path`; commit happens when the unit of work exits.

        `extra` is merged into the frontmatter (a None value removes the key). Every call appends
        a history row attributed to `author` ("user" or "agent:<run id>") with an optional `reason`.
        """
        rel, absolute = self.resolve(path)
        row = note_index.get_by_path(uow.session, rel)
        meta: dict[str, Any] = {}
        prior: bytes | None = None
        if row is not None:
            if note_id is not None and note_id != row.id:
                raise AppError(ErrorCode.CONFLICT, "path already belongs to another note")
            if expected_hash is not None and expected_hash != row.content_hash:
                raise AppError(ErrorCode.CONFLICT, "note changed since it was read")
            prior = self._indexed_bytes(absolute, row)
            meta, _ = frontmatter.parse(prior.decode("utf-8"))
            note_id, created = row.id, row.created
        else:
            clash = note_index.find_path_casefold(uow.session, rel)
            if clash is not None:
                raise AppError(ErrorCode.CONFLICT, f"path differs only by case from {clash.path}")
            if absolute.exists():
                raise AppError(ErrorCode.CONFLICT, "file exists but is not indexed; run reindex")
            if note_id is not None and note_index.get_by_id(uow.session, note_id) is not None:
                raise AppError(ErrorCode.CONFLICT, "note id already exists at another path")
            note_id, created = note_id or new_id(), utc_now_iso()
        now = utc_now_iso()
        meta.update(
            id=str(note_id), title=title, status=status.value, tainted=tainted, created=created,
            updated=now,
        )  # fmt: skip
        for key, value in (extra or {}).items():
            if value is None:
                meta.pop(key, None)
            else:
                meta[key] = value
        data = frontmatter.render(meta, body)
        rec = NoteRecord(
            id=note_id, path=rel, title=title, status=status, tainted=tainted,
            content_hash=frontmatter.content_hash(data), created=created, updated=now,
        )  # fmt: skip
        uow.stage_write(absolute, data, verify_prior=True, prior=prior)
        note_index.upsert(uow.session, rec, body, meta)
        note_versions.append(
            uow.session,
            rec.id,
            title=title,
            body=body,
            content_hash=rec.content_hash,
            author=author,
            reason=reason,
        )
        enqueue(uow.session, "note.written", {"id": str(rec.id), "path": rel})
        self.markers.expect(absolute, rec.content_hash)
        return rec

    @staticmethod
    def _indexed_bytes(absolute: Path, row: NoteRecord) -> bytes:
        """Read a note's file and insist it still matches the index (no silent clobbering)."""
        try:
            data = absolute.read_bytes()
        except FileNotFoundError as exc:
            raise AppError(ErrorCode.CONFLICT, "note file is missing; run reindex") from exc
        if frontmatter.content_hash(data) != row.content_hash:
            raise AppError(ErrorCode.CONFLICT, "note was edited outside Studiolo; run reindex")
        return data

    def read_note(self, uow: UnitOfWork, note_id: UUID) -> tuple[NoteRecord, str]:
        """Return an indexed note and its body (read from the file, the source of truth)."""
        rec = note_index.get_by_id(uow.session, note_id)
        if rec is None:
            raise AppError(ErrorCode.NOT_FOUND, "note not found")
        _, body = frontmatter.parse((self.root / rec.path).read_text(encoding="utf-8"))
        return rec, body

    def trash_note(self, uow: UnitOfWork, note_id: UUID) -> NoteRecord:
        """Soft delete: move the file into `.trash/` (frontmatter remembers where it came from)."""
        rec = note_index.get_by_id(uow.session, note_id)
        if rec is None or rec.deleted_at is not None:
            raise AppError(ErrorCode.NOT_FOUND, "note not found")
        source = self.root / rec.path
        raw = self._indexed_bytes(source, rec)
        meta, body = frontmatter.parse(raw.decode("utf-8"))
        now = utc_now_iso()
        meta.update(trashed_at=now, trashed_from=rec.path)
        data = frontmatter.render(meta, body)
        dest_rel = f"{TRASH_DIR}/{note_id}.md"
        dest = self.root / dest_rel
        trashed = rec.model_copy(
            update={
                "path": dest_rel,
                "deleted_at": now,
                "content_hash": frontmatter.content_hash(data),
            }
        )
        uow.stage_write(dest, data)
        uow.stage_delete(source, verify_prior=True, prior=raw)
        note_index.upsert(uow.session, trashed, body, meta)
        enqueue(uow.session, "note.trashed", {"id": str(note_id), "path": rec.path})
        self.markers.expect(dest, trashed.content_hash)
        return trashed

    def restore_note(self, uow: UnitOfWork, note_id: UUID) -> NoteRecord:
        """Move a trashed note back to the path it came from."""
        rec = note_index.get_by_id(uow.session, note_id)
        if rec is None or rec.deleted_at is None:
            raise AppError(ErrorCode.NOT_FOUND, "no such note in the trash")
        source = self.root / rec.path
        raw = self._indexed_bytes(source, rec)
        meta, body = frontmatter.parse(raw.decode("utf-8"))
        origin = str(meta.pop("trashed_from", ""))
        meta.pop("trashed_at", None)
        rel, target = self.resolve(origin)
        taken = note_index.find_path_casefold(uow.session, rel)
        if target.exists() or taken is not None:
            raise AppError(ErrorCode.CONFLICT, "original path is taken; cannot restore there")
        data = frontmatter.render(meta, body)
        restored = rec.model_copy(
            update={"path": rel, "deleted_at": None, "content_hash": frontmatter.content_hash(data)}
        )
        uow.stage_write(target, data, verify_prior=True, prior=None)
        uow.stage_delete(source, verify_prior=True, prior=raw)
        note_index.upsert(uow.session, restored, body, meta)
        enqueue(uow.session, "note.restored", {"id": str(note_id), "path": rel})
        self.markers.expect(target, restored.content_hash)
        return restored

    def purge_note(self, uow: UnitOfWork, note_id: UUID) -> None:
        """Delete a trashed note for good: its file, index row, tags and history."""
        rec = note_index.get_by_id(uow.session, note_id)
        if rec is None or rec.deleted_at is None:
            raise AppError(ErrorCode.NOT_FOUND, "no such note in the trash")
        source = self.root / rec.path
        raw = source.read_bytes() if source.exists() else None
        uow.stage_delete(source, verify_prior=raw is not None, prior=raw)
        note_index.delete(uow.session, note_id)
        enqueue(uow.session, "note.purged", {"id": str(note_id)})

    def update_meta(self, uow: UnitOfWork, note_id: UUID, extra: dict[str, Any]) -> NoteRecord:
        """Rewrite only a note's frontmatter keys (None removes a key); works for trashed notes.

        Used when a collection is renamed, deleted or restored. The body and history are untouched.
        """
        rec = note_index.get_by_id(uow.session, note_id)
        if rec is None:
            raise AppError(ErrorCode.NOT_FOUND, "note not found")
        absolute = self.root / rec.path
        raw = self._indexed_bytes(absolute, rec)
        meta, body = frontmatter.parse(raw.decode("utf-8"))
        before = dict(meta)
        for key, value in extra.items():
            if value is None:
                meta.pop(key, None)
            else:
                meta[key] = value
        if meta == before:
            return rec
        now = utc_now_iso()
        meta["updated"] = now
        data = frontmatter.render(meta, body)
        updated = rec.model_copy(
            update={"updated": now, "content_hash": frontmatter.content_hash(data)}
        )
        uow.stage_write(absolute, data, verify_prior=True, prior=raw)
        note_index.upsert(uow.session, updated, body, meta)
        enqueue(uow.session, "note.meta_updated", {"id": str(note_id), "path": rec.path})
        self.markers.expect(absolute, updated.content_hash)
        return updated
