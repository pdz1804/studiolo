"""Health checks behind `studiolo doctor`; read-only, so it is safe on a broken install."""

from dataclasses import dataclass
from typing import Literal

from sqlalchemy import text

from studiolo.storage.database import Database
from studiolo.storage.migrate import current_revision, head_revision
from studiolo.storage.paths import StudioloHome
from studiolo.storage.reindex import iter_note_files

Level = Literal["ok", "warn", "fail"]


@dataclass(frozen=True)
class Check:
    """One doctor finding."""

    name: str
    level: Level
    detail: str


def run_checks(home: StudioloHome) -> list[Check]:
    """Inspect the database, migrations, vault and vector support without changing anything."""
    checks: list[Check] = []
    if not home.vault_dir.is_dir():
        checks.append(Check("vault", "warn", f"vault directory missing: {home.vault_dir}"))
        files = 0
    else:
        files = len(iter_note_files(home.vault_dir))
        checks.append(Check("vault", "ok", f"{files} note file(s) in {home.vault_dir}"))
    if not home.db_path.is_file():
        checks.append(Check("database", "warn", "no database yet; it is created on first start"))
        return checks
    db = Database(home.db_path)
    try:
        with db.engine.connect() as conn:
            verdict = str(conn.execute(text("PRAGMA integrity_check")).scalar())
        if verdict != "ok":
            checks.append(Check("database", "fail", f"integrity_check: {verdict}"))
            return checks
        checks.append(Check("database", "ok", f"{home.db_path} passes integrity_check"))
        checks.extend(_migration_and_index(db, files))
        level: Level = "ok" if db.vector.available else "warn"
        checks.append(Check("vector search", level, db.vector.detail))
    finally:
        db.dispose()
    return checks


def _migration_and_index(db: Database, files: int) -> list[Check]:
    current, head = current_revision(db.engine), head_revision()
    if current != head:
        return [Check("migrations", "fail", f"database at {current}, app expects {head}")]
    out = [Check("migrations", "ok", f"at head ({head})")]
    with db.engine.connect() as conn:
        indexed = int(conn.execute(text("SELECT COUNT(*) FROM notes")).scalar() or 0)
    if indexed == files:
        out.append(Check("index", "ok", f"{indexed} indexed note(s) match the vault"))
    else:
        detail = f"{indexed} indexed vs {files} files; run `studiolo reindex`"
        out.append(Check("index", "warn", detail))
    return out
