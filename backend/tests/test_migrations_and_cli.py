"""Migrations (backup first), doctor, and the CLI commands."""

import shutil
import sqlite3
from pathlib import Path

import pytest
from typer.testing import CliRunner

from studiolo.cli.main import app
from studiolo.kernel import Kernel
from studiolo.storage.database import Database
from studiolo.storage.migrate import MIGRATIONS_DIR, current_revision, head_revision, migrate

SECOND_MIGRATION = '''"""Adds a table, standing in for a future migration."""

from alembic import op

revision = "0099"
down_revision = "__HEAD__"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create the marker table."""
    op.execute("CREATE TABLE added_later (x INTEGER)")
'''
SECOND_MIGRATION = SECOND_MIGRATION.replace("__HEAD__", head_revision())


def test_fresh_database_migrates_without_a_backup(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    assert migrate(db.engine, db.path, tmp_path / "backups") is None
    assert current_revision(db.engine) == head_revision()
    assert not (tmp_path / "backups").exists()
    db.dispose()


def test_pending_migration_takes_a_backup_before_applying(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups")
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO runs (id, trigger, status, started_at) VALUES ('r1','t','ok','now')"
        )

    scripts = tmp_path / "migrations"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    (scripts / "versions" / "0099_later.py").write_text(
        SECOND_MIGRATION.replace("__HEAD__", head_revision()), encoding="utf-8"
    )

    backup = migrate(db.engine, db.path, tmp_path / "backups", scripts)

    assert current_revision(db.engine) == "0099"
    assert backup is not None and backup.parent == tmp_path / "backups"
    # The backup holds the database as it was BEFORE the migration ran.
    snap = sqlite3.connect(backup)
    try:
        assert snap.execute("SELECT version_num FROM alembic_version").fetchone() == (
            head_revision(),
        )
        tables = {r[0] for r in snap.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "added_later" not in tables
        assert snap.execute("SELECT id FROM runs").fetchone() == ("r1",)
    finally:
        snap.close()
    # Already at head: nothing to do, nothing to back up.
    assert migrate(db.engine, db.path, tmp_path / "backups", scripts) is None
    db.dispose()


def test_failed_migration_raises_typed_error(tmp_path: Path) -> None:
    import pytest

    from studiolo.contracts.errors import AppError, ErrorCode

    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups")
    scripts = tmp_path / "migrations"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    broken = SECOND_MIGRATION.replace("CREATE TABLE added_later (x INTEGER)", "NOT VALID SQL")
    broken = broken.replace("__HEAD__", head_revision())
    (scripts / "versions" / "0099_later.py").write_text(broken, encoding="utf-8")
    with pytest.raises(AppError) as err:
        migrate(db.engine, db.path, tmp_path / "backups", scripts)
    assert err.value.code is ErrorCode.MIGRATION_ERROR
    assert list((tmp_path / "backups").glob("*.db"))  # the backup exists even though it failed
    db.dispose()


def test_kernel_wal_foreign_keys_and_fts_tokenizer(kernel: Kernel) -> None:
    with kernel.db.engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        sql = conn.exec_driver_sql("SELECT sql FROM sqlite_master WHERE name='notes_fts'").scalar()
        cols = [r[1] for r in conn.exec_driver_sql("PRAGMA table_info(chunks)")]
    assert "remove_diacritics 2" in str(sql)
    assert {"embedding_model_id", "dim", "normalization", "vector"} <= set(cols)


def test_cli_doctor_reindex_backup(isolated_home: Path, kernel: Kernel) -> None:
    kernel.close()
    (isolated_home / "vault" / "hand.md").write_text("# Hand\n\nbody", encoding="utf-8")
    runner = CliRunner()

    doctor = runner.invoke(app, ["doctor"])
    assert doctor.exit_code == 0
    assert f"[  ok] migrations: at head ({head_revision()})" in doctor.output
    assert "warn] index: 0 indexed vs 1 files" in doctor.output
    assert "vector search" in doctor.output

    reindexed = runner.invoke(app, ["reindex"])
    assert reindexed.exit_code == 0 and "added 1" in reindexed.output
    assert "[  ok] index: 1 indexed" in runner.invoke(app, ["doctor"]).output

    backup = runner.invoke(app, ["backup"])
    assert backup.exit_code == 0
    assert any((isolated_home / "backups").glob("*manual.db"))


def test_cli_without_a_database(isolated_home: Path) -> None:
    runner = CliRunner()
    assert runner.invoke(app, ["backup"]).exit_code == 1
    doctor = runner.invoke(app, ["doctor"])
    assert doctor.exit_code == 0 and "no database yet" in doctor.output


def test_doctor_checks_the_files_features_read_at_run_time(isolated_home: Path) -> None:
    doctor = CliRunner().invoke(app, ["doctor"])
    assert doctor.exit_code == 0
    for name in ("system agents", "system skills", "page reader", "time zones"):
        assert f"[  ok] {name}:" in doctor.output


def test_doctor_fails_when_system_agents_are_missing(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # A desktop build that forgot to bundle the system folder looks exactly like this.
    monkeypatch.setattr("studiolo.agents.specs.SYSTEM_DIR", tmp_path / "absent")
    doctor = CliRunner().invoke(app, ["doctor"])
    assert doctor.exit_code == 1
    assert "[fail] system agents: missing librarian, distiller" in doctor.output


def test_doctor_fails_on_outdated_schema(isolated_home: Path) -> None:
    isolated_home.mkdir(parents=True)
    conn = sqlite3.connect(isolated_home / "studiolo.db")
    conn.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
    conn.execute("INSERT INTO alembic_version VALUES ('0000')")
    conn.commit()
    conn.close()
    result = CliRunner().invoke(app, ["doctor"])
    assert result.exit_code == 1 and "database at 0000" in result.output
