"""Run Alembic migrations safely: lock, back up first, restore the backup if the upgrade fails."""

import contextlib
import os
import sqlite3
import time
from collections.abc import Generator
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Engine

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import utc_now_iso
from studiolo.storage.database import WRITE_OPTION

MIGRATIONS_DIR = Path(__file__).parent / "migrations"
KEEP_BACKUPS = 10
LOCK_TIMEOUT_SECONDS = 30.0
LOCK_STALE_SECONDS = 300.0


def _config(engine: Engine, script_dir: Path) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(script_dir))
    cfg.set_main_option("path_separator", "os")
    cfg.attributes["engine"] = engine
    return cfg


def current_revision(engine: Engine) -> str | None:
    """Return the revision the database is at, or None for a fresh file."""
    with engine.connect() as conn:
        return MigrationContext.configure(conn).get_current_revision()


def head_revision(script_dir: Path = MIGRATIONS_DIR) -> str:
    """Newest revision shipped with the app."""
    head = ScriptDirectory(str(script_dir)).get_current_head()
    if head is None:
        raise AppError(ErrorCode.MIGRATION_ERROR, "no migrations found")
    return head


def _copy_database(source_path: Path, dest_path: Path) -> None:
    """Copy one SQLite file onto another with the online backup API (safe under WAL)."""
    source = sqlite3.connect(source_path)
    dest = sqlite3.connect(dest_path)
    try:
        source.backup(dest)
    finally:
        dest.close()
        source.close()


def backup_database(db_path: Path, backups_dir: Path, label: str) -> Path:
    """Back the database up into `backups_dir`, keeping only the newest KEEP_BACKUPS files."""
    backups_dir.mkdir(parents=True, exist_ok=True)
    stamp = utc_now_iso().replace(":", "").replace(".", "")
    target = backups_dir / f"studiolo-{stamp}-{label}.db"
    _copy_database(db_path, target)
    # Names start with a sortable timestamp, so name order is age order.
    for old in sorted(backups_dir.glob("studiolo-*.db"))[:-KEEP_BACKUPS]:
        with contextlib.suppress(OSError):
            old.unlink()
    return target


@contextlib.contextmanager
def migration_lock(db_path: Path) -> Generator[None]:
    """Cross-process lock so the CLI and the server never migrate the same database at once."""
    lock = db_path.with_name(f"{db_path.name}.migrate.lock")
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
    while True:
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            try:
                if time.time() - lock.stat().st_mtime > LOCK_STALE_SECONDS:
                    lock.unlink(missing_ok=True)  # left behind by a crashed process
                    continue
            except FileNotFoundError:
                continue
            if time.monotonic() > deadline:
                raise AppError(ErrorCode.MIGRATION_ERROR, "another process is migrating") from None
            time.sleep(0.1)
        else:
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
            break
    try:
        yield
    finally:
        lock.unlink(missing_ok=True)


def migrate(
    engine: Engine,
    db_path: Path,
    backups_dir: Path,
    script_dir: Path = MIGRATIONS_DIR,
) -> Path | None:
    """Upgrade to head. Returns the backup path when an existing database was backed up first.

    If the upgrade fails the database is restored from that backup and a typed error is raised.
    """
    head = head_revision(script_dir)
    if current_revision(engine) == head:
        return None
    with migration_lock(db_path):
        current = current_revision(engine)  # another process may have finished while we waited
        if current == head:
            return None
        backup: Path | None = None
        if current is not None:
            # Only an already-migrated database holds data worth protecting.
            backup = backup_database(db_path, backups_dir, f"pre-{head}-from-{current}")
        cfg = _config(engine, script_dir)
        try:
            with engine.execution_options(**{WRITE_OPTION: True}).begin() as conn:
                cfg.attributes["connection"] = conn
                command.upgrade(cfg, "head")
        except Exception as exc:
            if backup is not None:
                engine.dispose()  # release file handles before overwriting the database
                _copy_database(backup, db_path)
            raise AppError(ErrorCode.MIGRATION_ERROR, f"migration failed: {exc}") from exc
        return backup
