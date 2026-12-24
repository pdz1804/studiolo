"""Migrations (backup first), doctor, and the CLI commands."""

import shutil
import sqlite3
from pathlib import Path

import pytest
from tests.helpers import scripts_up_to
from tests.lib_helpers import call, dump
from typer.testing import CliRunner

from studiolo.cli.main import app
from studiolo.kernel import Kernel
from studiolo.storage.database import Database
from studiolo.storage.migrate import MIGRATIONS_DIR, current_revision, head_revision, migrate
from studiolo.storage.paths import StudioloHome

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


def _rows(db: Database, columns: dict[str, list[str]]) -> dict[str, list[tuple[object, ...]]]:
    with db.engine.connect() as conn:
        return {
            table: sorted(
                (tuple(r) for r in conn.exec_driver_sql(f"SELECT {', '.join(cols)} FROM {table}")),
                key=repr,
            )
            for table, cols in columns.items()
        }


def test_upgrading_a_v0_3_1_database_keeps_every_row(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0011"))
    assert current_revision(db.engine) == "0011"
    with db.engine.begin() as conn:
        for statement in (
            "INSERT INTO chat_threads (id, title, agent_id, tainted, history_json, created, "
            "updated) VALUES ('t1','Raft','studiolo',1,'[]','now','now')",
            "INSERT INTO chat_messages (id, thread_id, seq, role, text, created) "
            "VALUES ('m1','t1',1,'user','hello','now')",
            "INSERT INTO chat_questions (id, thread_id, run_id, call_id, question, style, "
            "options_json, created) VALUES ('q1','t1','r1','c1','Which?','text','[]','now')",
            "INSERT INTO model_profiles (name, provider, model, updated) "
            "VALUES ('fast','ollama','llama3','now')",
            "INSERT INTO runs (id, trigger, status, started_at) VALUES ('r1','chat','ok','now')",
            "INSERT INTO approvals (id, action, action_version, input_json, surface, actor, "
            "tainted, status, created_at) "
            "VALUES ('a1','x',1,'{}','agent','a',0,'pending','now')",
        ):
            conn.exec_driver_sql(statement)
    with db.engine.connect() as conn:
        # FTS shadow tables are SQLite's own; the virtual table stands for them.
        tables = [
            r[0]
            for r in conn.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name != 'alembic_version' AND name NOT LIKE 'notes_fts_%'"
            )
        ]
        columns = {
            t: [r[1] for r in conn.exec_driver_sql(f"PRAGMA table_info({t})")] for t in tables
        }
    before = _rows(db, columns)

    assert migrate(db.engine, db.path, tmp_path / "backups") is not None

    assert current_revision(db.engine) == head_revision()
    assert _rows(db, columns) == before
    with db.engine.connect() as conn:
        assert conn.exec_driver_sql(
            "SELECT summary, summary_history_len FROM chat_threads"
        ).one() == (None, None)
        assert conn.exec_driver_sql("SELECT can_read_images FROM model_profiles").scalar() is None
        assert conn.exec_driver_sql("SELECT thinking FROM model_profiles").scalar() is None
        assert conn.exec_driver_sql(
            "SELECT input_price_per_mtok, cached_input_price_per_mtok, "
            "output_price_per_mtok, window_size FROM model_profiles"
        ).one() == (None, None, None, None)
    db.dispose()


def test_purging_a_thread_removes_its_rows_and_keeps_remembered_facts(kernel: Kernel) -> None:
    with kernel.db.engine.begin() as conn:
        for thread in ("t1", "t2"):
            conn.exec_driver_sql(
                "INSERT INTO chat_threads (id, title, agent_id, created, updated) "
                f"VALUES ('{thread}','x','studiolo','now','now')"
            )
            conn.exec_driver_sql(
                "INSERT INTO chat_files (id, thread_id, name, media_type, size_bytes, created) "
                f"VALUES ('f-{thread}','{thread}','a.pdf','application/pdf',1,'now')"
            )
            conn.exec_driver_sql(
                "INSERT INTO memory_facts (id, text, origin, thread_id, created, updated) "
                f"VALUES ('k-{thread}','a fact','chat','{thread}','now','now')"
            )
        conn.exec_driver_sql(
            "INSERT INTO memory_uses (thread_id, fact_id, used_at) "
            "VALUES ('t1','k-t1','now'), ('t2','k-t1','now'), ('t2','k-t2','now')"
        )

    with kernel.db.engine.begin() as conn:
        conn.exec_driver_sql("DELETE FROM chat_threads WHERE id = 't1'")

    def query(sql: str) -> list[tuple[object, ...]]:
        with kernel.db.engine.connect() as conn:
            return [tuple(r) for r in conn.exec_driver_sql(sql)]

    assert query("SELECT id FROM chat_files") == [("f-t2",)]
    assert query("SELECT id, origin, thread_id FROM memory_facts ORDER BY id") == [
        ("k-t1", "chat", None),
        ("k-t2", "chat", "t2"),
    ]
    assert query("SELECT thread_id, fact_id FROM memory_uses ORDER BY fact_id") == [
        ("t2", "k-t1"),
        ("t2", "k-t2"),
    ]

    # Forgetting a fact also forgets where it was used.
    with kernel.db.engine.begin() as conn:
        conn.exec_driver_sql("DELETE FROM memory_facts WHERE id = 'k-t1'")
    assert query("SELECT thread_id, fact_id FROM memory_uses") == [("t2", "k-t2")]

    # A file is shown on the message it was sent with, and outlives that message.
    with kernel.db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO chat_messages (id, thread_id, seq, role, text, created) "
            "VALUES ('m1','t2',1,'user','hi','now')"
        )
        conn.exec_driver_sql("UPDATE chat_files SET message_id = 'm1' WHERE id = 'f-t2'")
    assert query("SELECT message_id FROM chat_files") == [("m1",)]
    with kernel.db.engine.begin() as conn:
        conn.exec_driver_sql("DELETE FROM chat_messages WHERE id = 'm1'")
    assert query("SELECT id, message_id FROM chat_files") == [("f-t2", None)]


def test_memory_file_history_upgrade_and_sticky_marker(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0012"))
    with db.engine.begin() as conn:
        for thread in ("removed", "attached", "unknown"):
            conn.exec_driver_sql(
                "INSERT INTO chat_threads (id, title, agent_id, created, updated) "
                "VALUES (?, 'x', 'studiolo', 'now', 'now')",
                (thread,),
            )
        for thread in ("removed", "attached"):
            conn.exec_driver_sql(
                "INSERT INTO chat_files (id, thread_id, name, media_type, size_bytes, created) "
                "VALUES (?, ?, 'file.txt', 'text/plain', 1, 'now')",
                (thread, thread),
            )
        conn.exec_driver_sql("DELETE FROM chat_files WHERE id = 'removed'")
    backup = migrate(db.engine, db.path, tmp_path / "backups")
    assert backup is not None
    with db.engine.begin() as conn:
        # The old schema cannot prove that an existing chat never had a file.
        assert conn.exec_driver_sql("SELECT has_had_files FROM chat_threads").all() == [
            (1,),
            (1,),
            (1,),
        ]
        conn.exec_driver_sql(
            "INSERT INTO chat_threads (id, title, agent_id, created, updated) "
            "VALUES ('new', 'x', 'studiolo', 'now', 'now')"
        )
        assert (
            conn.exec_driver_sql(
                "SELECT has_had_files FROM chat_threads WHERE id = 'new'"
            ).scalar_one()
            == 0
        )
        conn.exec_driver_sql(
            "INSERT INTO chat_files (id, thread_id, name, media_type, size_bytes, created) "
            "VALUES ('new', 'new', 'file.txt', 'text/plain', 1, 'now')"
        )
        conn.exec_driver_sql("DELETE FROM chat_files WHERE id = 'new'")
        assert (
            conn.exec_driver_sql(
                "SELECT has_had_files FROM chat_threads WHERE id = 'new'"
            ).scalar_one()
            == 1
        )
    db.dispose()


def test_last_request_input_tokens_upgrade_preserves_run_totals(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0013"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO runs (id, trigger, status, input_tokens, output_tokens, started_at) "
            "VALUES ('r1', 'chat', 'succeeded', 300, 40, 'now')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT input_tokens, output_tokens, last_request_input_tokens "
            "FROM runs WHERE id = 'r1'"
        ).one() == (300, 40, None)
    db.dispose()


def test_profile_thinking_upgrade_keeps_profiles_and_settings(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0014"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO model_profiles (name, provider, model, temperature, max_tokens, "
            "can_read_images, updated) "
            "VALUES ('fast', 'openai', 'gpt-test', 0.2, 4096, 1, 'now')"
        )
        conn.exec_driver_sql(
            "INSERT INTO app_settings (key, value_json, updated) "
            "VALUES ('settings.chat', '{\"show_thinking\": false}', 'now')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT name, provider, model, temperature, max_tokens, can_read_images, thinking "
            "FROM model_profiles"
        ).one() == ("fast", "openai", "gpt-test", 0.2, 4096, 1, None)
        assert (
            conn.exec_driver_sql(
                "SELECT value_json FROM app_settings WHERE key = 'settings.chat'"
            ).scalar()
            == '{"show_thinking": false}'
        )
    db.dispose()


def test_run_cost_upgrade_preserves_old_runs_as_empty(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0014"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO runs (id, trigger, status, model_profile, input_tokens, output_tokens, "
            "last_request_input_tokens, started_at, finished_at) "
            "VALUES ('r1', 'chat', 'succeeded', 'fast', 300, 40, 120, 't0', 't1')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    assert current_revision(db.engine) == head_revision()
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT trigger, status, model_profile, input_tokens, output_tokens, "
            "last_request_input_tokens, provider, model_id, cache_read_tokens, "
            "cache_write_tokens, reasoning_tokens, cost_usd, price_version, is_local "
            "FROM runs WHERE id = 'r1'"
        ).one() == (
            "chat", "succeeded", "fast", 300, 40, 120,
            None, None, None, None, None, None, None, None,
        )  # fmt: skip
    db.dispose()


def test_budget_waiting_upgrade_marks_old_rows_as_not_waiting(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0017"))
    with db.engine.begin() as conn:
        for statement in (
            "INSERT INTO source_snapshots (id, url, content, status, created) "
            "VALUES ('s1','http://site.test/a','raw page','fetched','now')",
            "INSERT INTO automations (id, name, kind, cron, agent_id, created, updated) "
            "VALUES ('a1','Digest','cron','0 20 * * 0','digest-clerk','now','now')",
            "INSERT INTO automation_runs (id, automation_id, trigger_text, status, created_at) "
            "VALUES ('r1','a1','schedule','queued','now')",
            "INSERT INTO chat_threads (id, title, agent_id, tainted, history_json, created, "
            "updated) VALUES ('t1','Chat','studiolo',0,'[]','now','now')",
            "INSERT INTO chat_questions (id, thread_id, run_id, call_id, question, style, "
            "options_json, created) VALUES ('q1','t1','r1','c1','Which?','text','[]','now')",
        ):
            conn.exec_driver_sql(statement)
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    assert current_revision(db.engine) == head_revision()
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT id, content, status, waiting_for_budget FROM source_snapshots"
        ).one() == ("s1", "raw page", "fetched", 0)
        assert conn.exec_driver_sql(
            "SELECT id, status, waiting_for_budget FROM automation_runs"
        ).one() == ("r1", "queued", 0)
        assert conn.exec_driver_sql(
            "SELECT id, question, kind, pending_text FROM chat_questions"
        ).one() == ("q1", "Which?", "ask", None)
        columns = {
            t: {r[1] for r in conn.exec_driver_sql(f"PRAGMA table_info({t})")}
            for t in ("source_snapshots", "automation_runs", "chat_questions")
        }
    assert "waiting_for_budget" in columns["source_snapshots"]
    assert "waiting_for_budget" in columns["automation_runs"]
    assert {"kind", "pending_text"} <= columns["chat_questions"]
    db.dispose()


def test_import_hash_upgrade_adds_column_and_keeps_note_props(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0018"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
            "updated) VALUES ('n1','notes/n1.md','Note','accepted',0,'h','now','now')"
        )
        conn.exec_driver_sql(
            "INSERT INTO note_props (note_id, source_url, author) "
            "VALUES ('n1','http://site.test/a','user')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    assert current_revision(db.engine) == head_revision()
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT note_id, source_url, author, import_hash FROM note_props"
        ).one() == ("n1", "http://site.test/a", "user", None)
    db.dispose()


def test_note_questions_upgrade_adds_columns_and_keeps_rows(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0020"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
            "updated) VALUES ('n1','notes/n1.md','Note','accepted',0,'h','now','now')"
        )
        conn.exec_driver_sql(
            "INSERT INTO note_props (note_id, source_url, author) "
            "VALUES ('n1','http://site.test/a','user')"
        )
        conn.exec_driver_sql(
            "INSERT INTO review_items (id, status, title, body, author, tainted, created) "
            "VALUES ('r1','pending','Draft','Body','studiolo',0,'now')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    assert current_revision(db.engine) == head_revision()
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql("SELECT id, questions_json FROM review_items").one() == (
            "r1",
            None,
        )
        assert conn.exec_driver_sql(
            "SELECT note_id, source_url, author, questions_json FROM note_props"
        ).one() == ("n1", "http://site.test/a", "user", None)
    db.dispose()


def test_draft_claims_upgrade_adds_column_and_keeps_rows(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups", scripts_up_to(tmp_path, "0021"))
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO review_items (id, status, title, body, author, tainted, created) "
            "VALUES ('r1','pending','Draft','Body','studiolo',0,'now')"
        )
    assert migrate(db.engine, db.path, tmp_path / "backups") is not None
    assert current_revision(db.engine) == head_revision()
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql(
            "SELECT id, title, questions_json, claims_json FROM review_items"
        ).one() == ("r1", "Draft", None, None)
    db.dispose()


def test_questions_upgrade_and_recall_read_need_no_model(
    registry, isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from pydantic_ai.models import Model

    from studiolo.agents import profile_store, profiles

    def refuse_upgrade(*args: object, **kwargs: object) -> Model:
        raise AssertionError(f"unexpected model construction: {args} {kwargs}")

    monkeypatch.setattr(profile_store, "resolve_model", refuse_upgrade)
    monkeypatch.setattr(profiles, "resolve_model", refuse_upgrade)
    kernel = _upgrade_0019_with(
        registry,
        isolated_home,
        "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
        "updated) VALUES ('00000000-0000-4000-8000-000000000001','notes/n1.md','Old note',"
        "'accepted',0,'h','now','now')",
    )
    asked: list[str] = []

    def refuse(name: str) -> Model:
        asked.append(name)
        raise AssertionError(f"unexpected model request for {name}")

    try:
        kernel.model_resolver = refuse
        items = call(kernel, "library.recall.due", {}).items
        assert [(i.title, i.questions) for i in items] == [("Old note", ["Old note"])]
        assert call(kernel, "library.review.list", {}).total == 0
        assert asked == []
    finally:
        kernel.close()


def _upgrade_0019_with(registry, isolated_home: Path, statement: str) -> Kernel:
    isolated_home.mkdir(parents=True, exist_ok=True)
    db = Database(isolated_home / "studiolo.db")
    try:
        migrate(db.engine, db.path, isolated_home / "backups", scripts_up_to(isolated_home, "0019"))
        with db.engine.begin() as conn:
            conn.exec_driver_sql(statement)
    finally:
        db.dispose()
    return Kernel(StudioloHome.resolve(), registry)


def test_first_run_state_upgrade_marks_existing_data_as_dismissed(
    registry, isolated_home: Path
) -> None:
    kernel = _upgrade_0019_with(
        registry,
        isolated_home,
        "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
        "updated) VALUES ('n1','notes/n1.md','Old note','accepted',0,'h','now','now')",
    )
    try:
        assert dump(call(kernel, "settings.first_run.get")) == {"status": "dismissed"}
    finally:
        kernel.close()


def test_an_existing_database_with_only_settings_is_not_treated_as_new(
    registry, isolated_home: Path
) -> None:
    kernel = _upgrade_0019_with(
        registry,
        isolated_home,
        "INSERT INTO app_settings (key, value_json, updated) "
        "VALUES ('settings.chat', '{\"show_thinking\": false}', 'now')",
    )
    try:
        assert dump(call(kernel, "settings.first_run.get")) == {"status": "dismissed"}
        assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": False}
    finally:
        kernel.close()


def test_an_existing_database_with_only_review_items_is_not_treated_as_new(
    registry, isolated_home: Path
) -> None:
    kernel = _upgrade_0019_with(
        registry,
        isolated_home,
        "INSERT INTO review_items (id, status, title, body, author, tainted, created) "
        "VALUES ('r1','pending','Draft','Body','studiolo',0,'now')",
    )
    try:
        assert dump(call(kernel, "settings.first_run.get")) == {"status": "dismissed"}
    finally:
        kernel.close()


def test_an_existing_database_with_only_agent_state_is_not_treated_as_new(
    registry, isolated_home: Path
) -> None:
    kernel = _upgrade_0019_with(
        registry,
        isolated_home,
        "INSERT INTO agent_state (agent_id, enabled) VALUES ('studiolo', 0)",
    )
    try:
        assert dump(call(kernel, "settings.first_run.get")) == {"status": "dismissed"}
    finally:
        kernel.close()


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
    assert "vector search" not in doctor.output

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
    assert "[fail] system agents: missing studiolo, distiller" in doctor.output


def test_doctor_fails_on_outdated_schema(isolated_home: Path) -> None:
    isolated_home.mkdir(parents=True)
    conn = sqlite3.connect(isolated_home / "studiolo.db")
    conn.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
    conn.execute("INSERT INTO alembic_version VALUES ('0000')")
    conn.commit()
    conn.close()
    result = CliRunner().invoke(app, ["doctor"])
    assert result.exit_code == 1 and "database at 0000" in result.output
