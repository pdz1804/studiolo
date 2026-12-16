"""Unit of work: one SQLite transaction plus staged file operations that commit together.

Ordering (documented in the phase design): `BEGIN IMMEDIATE` (write units) -> stage files (temp
written + fsynced) -> run DB statements in the open transaction -> apply file operations
(`os.replace`, bounded retry on Windows sharing violations) -> COMMIT. A failure before COMMIT
rolls the DB back and reverts every applied file operation, so the old note is never lost. If
COMMIT itself fails after files were applied, the prior bytes are restored best-effort; the vault
is the source of truth and `reindex` heals any leftover drift.
"""

import logging
import os
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

from sqlalchemy import Engine
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.storage.database import WRITE_OPTION

log = logging.getLogger(__name__)
REPLACE_TRIES = 20
REPLACE_PAUSE_SECONDS = 0.05  # about one second in total: a busy computer holds files longer


def fsync_dir(path: Path) -> None:
    """Flush a directory entry to disk; not supported on Windows, so skipped there."""
    if os.name == "nt":
        return
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def replace_file(src: Path, dst: Path) -> None:
    """`os.replace` that survives brief Windows sharing violations (AV, indexers, readers).

    PermissionError is retried a few times; any remaining OSError becomes a typed vault error.
    """
    for attempt in range(1, REPLACE_TRIES + 1):
        try:
            os.replace(src, dst)
            return
        except PermissionError as exc:
            if attempt == REPLACE_TRIES:
                raise AppError(ErrorCode.VAULT_ERROR, f"cannot replace {dst.name}: {exc}") from exc
            time.sleep(REPLACE_PAUSE_SECONDS)
        except OSError as exc:
            raise AppError(ErrorCode.VAULT_ERROR, f"cannot replace {dst.name}: {exc}") from exc


def remove_file(path: Path) -> None:
    """Delete a file that no row points at any more; a failure is logged, never raised.

    Windows refuses to delete a file that is still open (a download, AV), so that is retried.
    """
    for attempt in range(1, REPLACE_TRIES + 1):
        try:
            path.unlink(missing_ok=True)
            return
        except OSError as exc:
            if attempt == REPLACE_TRIES or not isinstance(exc, PermissionError):
                log.error("could not delete %s: %s", path, exc)
                return
            time.sleep(REPLACE_PAUSE_SECONDS)


def write_temp(dest: Path, data: bytes) -> Path:
    """Write `data` to a fsynced temp file next to `dest` (same filesystem, so rename is atomic)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    # uuid suffix: concurrent writers of one note must never share a temp file.
    tmp = dest.with_name(f".{dest.name}.{uuid4().hex}.tmp")
    with open(tmp, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    return tmp


def _read_or_none(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


@dataclass
class FileOp:
    """A staged change to one file: write `data` (or delete when `data` is None)."""

    path: Path
    data: bytes | None
    tmp: Path | None = None
    # When set, the file must still hold exactly `prior` (None = absent) at apply time.
    verify_prior: bool = False
    prior: bytes | None = None
    previous: bytes | None = None
    applied: bool = False

    def apply(self) -> None:
        """Perform the change, remembering the prior content for revert."""
        self.previous = _read_or_none(self.path)
        if self.verify_prior and self.previous != self.prior:
            raise AppError(ErrorCode.CONFLICT, f"{self.path.name} changed while it was being saved")
        if self.data is None:
            self.path.unlink(missing_ok=True)
            self.applied = True
        else:
            assert self.tmp is not None
            replace_file(self.tmp, self.path)
            # Mark applied first: a failing directory fsync must still be reverted.
            self.applied = True
            fsync_dir(self.path.parent)

    def revert(self) -> None:
        """Undo `apply`, restoring prior bytes or removing a newly created file."""
        if not self.applied:
            return
        if self.previous is None:
            self.path.unlink(missing_ok=True)
        else:
            tmp = write_temp(self.path, self.previous)
            replace_file(tmp, self.path)
        self.applied = False

    def discard_temp(self) -> None:
        """Remove an unused temp file."""
        if self.tmp is not None:
            self.tmp.unlink(missing_ok=True)


@dataclass
class UnitOfWork:
    """A DB session plus staged file operations committed as one."""

    session: Session
    ops: list[FileOp] = field(default_factory=lambda: [])
    on_committed: list[Callable[[], None]] = field(default_factory=lambda: [])

    def after_commit(self, task: Callable[[], None]) -> None:
        """Run `task` once the transaction is committed, never if it rolls back.

        For what cannot be undone, such as deleting a file. A task that fails is logged: the
        commit stands.
        """
        self.on_committed.append(task)

    def stage_write(
        self, path: Path, data: bytes, *, verify_prior: bool = False, prior: bytes | None = None
    ) -> None:
        """Stage `data` for `path`; the temp file is on disk (fsynced) already.

        With `verify_prior`, applying fails with CONFLICT if the file no longer holds `prior`.
        """
        op = FileOp(path, data, tmp=write_temp(path, data), verify_prior=verify_prior, prior=prior)
        self.ops.append(op)

    def stage_delete(
        self, path: Path, *, verify_prior: bool = False, prior: bytes | None = None
    ) -> None:
        """Stage removal of `path` (optionally only if it still holds `prior`)."""
        self.ops.append(FileOp(path, None, verify_prior=verify_prior, prior=prior))

    def commit(self) -> None:
        """Apply staged files then commit; undo everything if either step fails."""
        try:
            for op in self.ops:
                op.apply()
            self.session.commit()
        except BaseException:
            self.session.rollback()
            self.rollback_files(raise_on_failure=False)
            raise
        finally:
            for op in self.ops:
                op.discard_temp()
        for task in self.on_committed:
            # Raising here would make the caller revert files of a transaction already committed.
            try:
                task()
            except Exception:
                log.exception("a task run after commit failed")

    def rollback_files(self, *, raise_on_failure: bool = True) -> None:
        """Revert every applied op (newest first), always remove temps, report failures once."""
        failed: list[str] = []
        for op in reversed(self.ops):
            try:
                op.revert()
            except (OSError, AppError) as exc:
                log.error("could not restore %s: %s", op.path, exc)
                failed.append(op.path.name)
        for op in self.ops:
            op.discard_temp()
        if failed and raise_on_failure:
            raise AppError(
                ErrorCode.VAULT_ERROR, f"could not restore {', '.join(failed)}; run reindex"
            )


@contextmanager
def unit_of_work(engine: Engine, *, write: bool = True) -> Generator[UnitOfWork]:
    """Open a unit of work; commits on clean exit, rolls everything back on error.

    Write units start with BEGIN IMMEDIATE, so pre-checks run under the write lock and racing
    writers queue (up to the busy timeout) instead of both passing the same check.
    """
    bound = engine.execution_options(**{WRITE_OPTION: write})
    session = Session(bound, expire_on_commit=False)
    uow = UnitOfWork(session)
    try:
        yield uow
        uow.commit()
    except BaseException:
        session.rollback()
        uow.rollback_files(raise_on_failure=False)  # failures are logged; the real error wins
        raise
    finally:
        session.close()
