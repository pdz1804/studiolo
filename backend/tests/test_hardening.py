"""Concurrency, external edits, destructive reindex, Windows paths, migrations and guards."""

import dataclasses
import os
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect
from tests.helpers import RUNS
from typer.testing import CliRunner

from studiolo.api import create_app
from studiolo.api.security import ui_ports_from_env
from studiolo.cli.main import app as cli_app
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import ActionRegistry, CallerContext, InvokeResult, Kernel, invoke
from studiolo.storage import frontmatter
from studiolo.storage.database import Database
from studiolo.storage.migrate import (
    MIGRATIONS_DIR,
    backup_database,
    current_revision,
    head_revision,
    migrate,
)
from studiolo.storage.note_index import list_all
from studiolo.storage.reindex import reindex
from studiolo.storage.search import search_notes
from studiolo.storage.uow import UnitOfWork, unit_of_work

UI = CallerContext(surface=Surface.UI)
AGENT = CallerContext(surface=Surface.AGENT, actor="agent:test")


def _race(kernel: Kernel, calls: list[Callable[[], InvokeResult]]) -> list[Any]:
    """Run calls on separate threads released together; return each result or exception."""
    barrier = threading.Barrier(len(calls))

    def run(call: Callable[[], InvokeResult]) -> Any:
        barrier.wait()
        try:
            return call()
        except AppError as exc:
            return exc

    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(run, calls))


def _write(kernel: Kernel, path: str, title: str, body: str = "") -> Any:
    with kernel.uow() as uow:
        return kernel.vault.write_note(uow, path=path, title=title, body=body)


# --- serialized writes -------------------------------------------------------------------


def test_double_approve_executes_exactly_once(kernel: Kernel) -> None:
    RUNS.clear()
    held = invoke(kernel, "test.count", {}, AGENT).approval
    assert held is not None
    body = {"approval_id": str(held.approval_id), "decision": "approve"}
    results = _race(kernel, [lambda: invoke(kernel, "approvals.decide", body, UI)] * 2)
    errors = [r for r in results if isinstance(r, AppError)]
    assert len(errors) == 1 and errors[0].code is ErrorCode.APPROVAL_ALREADY_DECIDED
    assert len(RUNS) == 1


def test_racing_idempotency_key_runs_once_and_replays(kernel: Kernel) -> None:
    RUNS.clear()
    caller = CallerContext(surface=Surface.UI, idempotency_key="race-1")
    results = _race(kernel, [lambda: invoke(kernel, "test.count", {}, caller)] * 3)
    assert all(isinstance(r, InvokeResult) for r in results)
    assert len(RUNS) == 1
    assert sorted(r.replayed for r in results) == [False, True, True]
    assert len({r.output.model_dump_json() for r in results if r.output}) == 1


def test_two_writers_with_one_expected_hash_one_conflicts(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "Start")

    def write(title: str) -> Callable[[], InvokeResult]:
        body = {"path": "n.md", "title": title, "expected_hash": rec.content_hash}
        return lambda: invoke(kernel, "test.write_note", body, UI)

    results = _race(kernel, [write("A"), write("B")])
    errors = [r for r in results if isinstance(r, AppError)]
    assert len(errors) == 1 and errors[0].code is ErrorCode.CONFLICT
    assert sum(isinstance(r, InvokeResult) for r in results) == 1


# --- external edits ---------------------------------------------------------------------


def test_write_refuses_to_clobber_an_external_edit(kernel: Kernel) -> None:
    _write(kernel, "n.md", "Mine", "v1")
    path = kernel.vault.root / "n.md"
    path.write_text(path.read_text(encoding="utf-8") + "\nedited in Obsidian", encoding="utf-8")
    edited = path.read_bytes()
    with pytest.raises(AppError) as err:
        _write(kernel, "n.md", "Mine", "v2")
    assert err.value.code is ErrorCode.CONFLICT and path.read_bytes() == edited
    with kernel.uow() as uow, pytest.raises(AppError):
        kernel.vault.trash_note(uow, list_all(uow.session)[0].id)
    with kernel.uow() as uow:  # reindex adopts the edit; then writing works again
        reindex(kernel.vault, uow)
    assert _write(kernel, "n.md", "Mine", "v3").title == "Mine"


def test_write_conflicts_when_the_file_vanished(kernel: Kernel) -> None:
    _write(kernel, "n.md", "Mine")
    (kernel.vault.root / "n.md").unlink()
    with pytest.raises(AppError) as err:
        _write(kernel, "n.md", "Mine")
    assert err.value.code is ErrorCode.CONFLICT


def test_edit_between_staging_and_commit_is_caught_at_apply_time(kernel: Kernel) -> None:
    _write(kernel, "n.md", "Mine")
    path = kernel.vault.root / "n.md"
    with pytest.raises(AppError) as err, unit_of_work(kernel.db.engine) as uow:
        kernel.vault.write_note(uow, path="n.md", title="Changed", body="x")
        path.write_text("someone else wrote this", encoding="utf-8")
    assert err.value.code is ErrorCode.CONFLICT
    assert path.read_text(encoding="utf-8") == "someone else wrote this"


# --- reindex safety -----------------------------------------------------------------------


def test_reindex_refuses_to_empty_the_index_without_force(kernel: Kernel) -> None:
    for name in ("a", "b"):
        _write(kernel, f"{name}.md", name)
    for f in kernel.vault.root.glob("*.md"):
        f.unlink()
    with pytest.raises(AppError) as err:
        invoke(kernel, "vault.reindex", {}, CallerContext(surface=Surface.CLI))
    assert err.value.code is ErrorCode.REINDEX_REFUSED
    with kernel.uow(write=False) as uow:
        assert len(list_all(uow.session)) == 2  # nothing was dropped
    forced = invoke(kernel, "vault.reindex", {"force": True}, CallerContext(surface=Surface.CLI))
    assert forced.output is not None and forced.output.model_dump()["removed"] == 2


def test_reindex_refuses_to_drop_most_of_the_index(kernel: Kernel) -> None:
    for name in ("a", "b", "c"):
        _write(kernel, f"{name}.md", name)
    (kernel.vault.root / "a.md").unlink()
    (kernel.vault.root / "b.md").unlink()
    with pytest.raises(AppError) as err, kernel.uow() as uow:
        reindex(kernel.vault, uow)
    assert err.value.code is ErrorCode.REINDEX_REFUSED
    with kernel.uow() as uow:
        assert reindex(kernel.vault, uow, force=True).removed == 2


def test_cli_reindex_needs_force_to_empty_the_index(isolated_home: Path, kernel: Kernel) -> None:
    _write(kernel, "a.md", "A")
    (kernel.vault.root / "a.md").unlink()
    kernel.close()
    runner = CliRunner()
    refused = runner.invoke(cli_app, ["reindex"])
    assert refused.exit_code == 1 and "refusing" in refused.output
    assert runner.invoke(cli_app, ["reindex", "--force"]).exit_code == 0


def test_reindex_never_rewrites_a_file_that_has_an_id(kernel: Kernel) -> None:
    raw = (
        b"\xef\xbb\xbf---\r\n# my comment\r\n"
        b"id: 6f1b0b1e-4f4e-4f0e-9f0e-0123456789ab\r\n---\r\nbody\r\n"
    )
    path = kernel.vault.root / "mine.md"
    path.write_bytes(raw)
    with kernel.uow() as uow:
        assert reindex(kernel.vault, uow).added == 1
    assert path.read_bytes() == raw


def test_injecting_an_id_preserves_bom_line_endings_comments_and_body() -> None:
    raw = b"\xef\xbb\xbf---\r\n# keep me\r\ntitle: T\r\n---\r\nbody \xc3\xa9\r\n\r\ntail"
    out = frontmatter.inject_keys(raw, {"id": "X"})
    assert (
        out == b'\xef\xbb\xbf---\r\nid: "X"\r\n# keep me\r\ntitle: T\r\n'
        b"---\r\nbody \xc3\xa9\r\n\r\ntail"
    )
    bare = b"no frontmatter\r\nline"
    assert frontmatter.inject_keys(bare, {"id": "X"}) == b'---\r\nid: "X"\r\n---\r\n' + bare


def test_reindex_handles_two_notes_swapping_paths(kernel: Kernel) -> None:
    a = _write(kernel, "a.md", "A")
    b = _write(kernel, "b.md", "B")
    root = kernel.vault.root
    (root / "a.md").rename(root / "tmp.md")
    (root / "b.md").rename(root / "a.md")
    (root / "tmp.md").rename(root / "b.md")
    with kernel.uow() as uow:
        report = reindex(kernel.vault, uow)
        rows = {r.path: r.id for r in list_all(uow.session)}
    assert report.updated == 2 and report.skipped == []
    assert rows == {"a.md": b.id, "b.md": a.id}


def test_files_in_trash_are_never_live_notes(kernel: Kernel) -> None:
    trash = kernel.vault.root / ".trash"
    trash.mkdir()
    (trash / "orphan.md").write_text("# Orphan\n\nsecretword", encoding="utf-8")
    with kernel.uow() as uow:
        reindex(kernel.vault, uow)
        (row,) = list_all(uow.session)
        assert row.deleted_at is not None
        assert search_notes(uow.session, "secretword") == []


# --- os.replace and rollback -------------------------------------------------------------


def test_replace_retries_brief_permission_errors(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = os.replace
    calls: list[int] = []

    def flaky(src: Any, dst: Any) -> None:
        calls.append(1)
        if len(calls) < 3:
            raise PermissionError("sharing violation")
        real(src, dst)

    monkeypatch.setattr("studiolo.storage.uow.os.replace", flaky)
    assert _write(kernel, "n.md", "Mine").path == "n.md"
    assert len(calls) == 3 and (kernel.vault.root / "n.md").exists()


def test_replace_gives_up_with_a_typed_error(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    def locked(*_: object) -> None:
        raise PermissionError("locked")

    monkeypatch.setattr("studiolo.storage.uow.os.replace", locked)
    with pytest.raises(AppError) as err:
        _write(kernel, "n.md", "Mine")
    assert err.value.code is ErrorCode.VAULT_ERROR
    monkeypatch.undo()
    assert not (kernel.vault.root / "n.md").exists()


def test_rollback_reverts_every_op_even_when_one_revert_fails(kernel: Kernel) -> None:
    root = kernel.vault.root
    (root / "x.md").write_text("old x", encoding="utf-8")
    (root / "y.md").write_text("old y", encoding="utf-8")
    uow = UnitOfWork(Session(kernel.db.engine))
    uow.stage_write(root / "x.md", b"new x")
    uow.stage_write(root / "y.md", b"new y")
    for op in uow.ops:
        op.apply()

    def broken_revert() -> None:
        raise OSError("cannot restore")

    uow.ops[1].revert = broken_revert  # type: ignore[method-assign]  # y is the newest: reverted first
    with pytest.raises(AppError) as err:
        uow.rollback_files()
    assert err.value.code is ErrorCode.VAULT_ERROR and "y.md" in err.value.message
    assert (root / "x.md").read_text(encoding="utf-8") == "old x"  # still reverted
    assert [p for p in root.iterdir() if p.name.endswith(".tmp")] == []
    uow.session.close()


def test_failing_directory_fsync_still_reverts(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    _write(kernel, "n.md", "Mine", "old")
    path = kernel.vault.root / "n.md"
    before = path.read_bytes()

    def bad_fsync(_: Path) -> None:
        raise OSError("fsync failed")

    monkeypatch.setattr("studiolo.storage.uow.fsync_dir", bad_fsync)
    with pytest.raises(OSError, match="fsync failed"):
        _write(kernel, "n.md", "Mine", "new")
    assert path.read_bytes() == before


# --- events ---------------------------------------------------------------------------------


def test_prune_drops_old_history_but_ids_keep_growing(kernel: Kernel) -> None:
    invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, UI)
    old = "2020-01-01T00:00:00.000Z"
    with kernel.uow() as uow:
        uow.session.execute(text("UPDATE events SET created_at = :o"), {"o": old})
        uow.session.execute(text("UPDATE outbox SET relayed_at = :o"), {"o": old})
    assert kernel.bus.prune() == 2
    assert kernel.bus.fetch_after(0) == []
    invoke(kernel, "test.write_note", {"path": "b.md", "title": "B"}, UI)
    (event,) = kernel.bus.fetch_after(0)
    assert event.id == 2  # AUTOINCREMENT: no id reuse after pruning
    assert kernel.bus.latest_id() == 2


# --- approvals re-checks -----------------------------------------------------------------


def test_approve_rechecks_surface_and_stored_input(kernel: Kernel) -> None:
    held = invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, AGENT).approval
    assert held is not None
    spec = kernel.registry.get("test.write_note")
    registry: ActionRegistry = kernel.registry
    registry._actions["test.write_note"] = dataclasses.replace(  # pyright: ignore[reportPrivateUsage]
        spec, surfaces=frozenset({Surface.UI})
    )
    body = {"approval_id": str(held.approval_id), "decision": "approve"}
    with pytest.raises(AppError) as err:
        invoke(kernel, "approvals.decide", body, UI)
    assert err.value.code is ErrorCode.APPROVAL_STALE
    registry._actions["test.write_note"] = spec  # pyright: ignore[reportPrivateUsage]

    with kernel.uow() as uow:
        uow.session.execute(text("UPDATE approvals SET input_json = '{\"nope\": 1}'"))
    with pytest.raises(AppError) as err2:
        invoke(kernel, "approvals.decide", body, UI)
    assert err2.value.code is ErrorCode.APPROVAL_STALE
    pending = invoke(kernel, "approvals.list", {"status": "pending"}, UI).output
    assert pending is not None and len(pending.model_dump()["approvals"]) == 1  # still decidable


# --- paths ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad",
    ["a:b.md", "C:/x.md", "a<b.md", 'a"b.md', "a|b.md", "a?.md", "a*.md", "a\x01.md",
     "CON.md", "dir/aux.md", "NUL.txt.md", "com1.md", "LPT9.md", "dir./x.md", "a /x.md"],
)  # fmt: skip
def test_windows_hostile_paths_are_rejected(kernel: Kernel, bad: str) -> None:
    with pytest.raises(AppError) as err:
        kernel.vault.resolve(bad)
    assert err.value.code is ErrorCode.INVALID_PATH


def test_paths_that_differ_only_by_case_conflict(kernel: Kernel) -> None:
    _write(kernel, "Note.md", "One")
    with pytest.raises(AppError) as err:
        _write(kernel, "note.md", "Two")
    assert err.value.code is ErrorCode.CONFLICT
    assert _write(kernel, "Note.md", "One again").path == "Note.md"


def test_frontmatter_fence_must_be_a_whole_line() -> None:
    assert frontmatter.parse("----\nid: x\n---\nbody")[0] == {}
    assert frontmatter.parse("--- x\nid: x\n---\nbody")[0] == {}
    assert frontmatter.parse("---  \nid: x\n---  \nbody") == ({"id": "x"}, "body")


# --- migrations -----------------------------------------------------------------------------

BAD_MIGRATION = '''"""Creates a table, then fails."""

from alembic import op

revision = "0099"
down_revision = "__HEAD__"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Half-apply, then explode."""
    op.execute("CREATE TABLE half_done (x INTEGER)")
    op.execute("NOT VALID SQL")
'''
BAD_MIGRATION = BAD_MIGRATION.replace("__HEAD__", head_revision())


def _scripts_with(tmp_path: Path, source: str) -> Path:
    import shutil

    scripts = tmp_path / "migrations"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    (scripts / "versions" / "0099_later.py").write_text(
        source.replace("__HEAD__", head_revision()), encoding="utf-8"
    )
    return scripts


def test_failed_migration_leaves_the_database_as_it_was(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups")
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO runs (id, trigger, status, started_at) VALUES ('r1','t','ok','now')"
        )
    scripts = _scripts_with(tmp_path, BAD_MIGRATION)
    with pytest.raises(AppError) as err:
        migrate(db.engine, db.path, tmp_path / "backups", scripts)
    assert err.value.code is ErrorCode.MIGRATION_ERROR
    assert current_revision(db.engine) == head_revision()
    with db.engine.connect() as conn:
        tables = {r[0] for r in conn.exec_driver_sql("SELECT name FROM sqlite_master")}
        assert "half_done" not in tables
        assert conn.exec_driver_sql("SELECT id FROM runs").scalar() == "r1"
    db.dispose()


def test_migration_lock_blocks_a_second_migrator(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db = Database(tmp_path / "s.db")
    lock = tmp_path / "s.db.migrate.lock"
    lock.write_text("999", encoding="utf-8")
    monkeypatch.setattr("studiolo.storage.migrate.LOCK_TIMEOUT_SECONDS", 0.3)
    with pytest.raises(AppError) as err:
        migrate(db.engine, db.path, tmp_path / "backups")
    assert err.value.code is ErrorCode.MIGRATION_ERROR and "another process" in err.value.message
    assert current_revision(db.engine) is None
    monkeypatch.setattr("studiolo.storage.migrate.LOCK_STALE_SECONDS", 0.0)
    migrate(db.engine, db.path, tmp_path / "backups")  # a stale lock is taken over
    assert current_revision(db.engine) == head_revision() and not lock.exists()
    db.dispose()


def test_only_the_newest_ten_backups_are_kept(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    migrate(db.engine, db.path, tmp_path / "backups")
    backups = tmp_path / "backups"
    backups.mkdir(exist_ok=True)
    for i in range(12):
        (backups / f"studiolo-2020-01-{i + 1:02d}T000000000Z-old.db").write_bytes(b"x")
    newest = backup_database(db.path, backups, "manual")
    kept = sorted(p.name for p in backups.glob("studiolo-*.db"))
    assert len(kept) == 10 and newest.name in kept
    assert "studiolo-2020-01-01T000000000Z-old.db" not in kept
    db.dispose()


# --- HTTP guards ----------------------------------------------------------------------------


def test_websocket_connections_are_refused(client: TestClient) -> None:
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/api/ws"):
        pass


def test_idempotency_key_length_is_capped(client: TestClient, kernel: Kernel) -> None:
    res = client.post("/api/actions/test.count", json={}, headers={"Idempotency-Key": "k" * 201})
    assert res.status_code == 422
    with pytest.raises(AppError) as err:
        invoke(kernel, "test.count", {}, CallerContext(Surface.UI, idempotency_key="k" * 201))
    assert err.value.code is ErrorCode.INVALID_INPUT


def test_ui_origins_are_configurable(registry: ActionRegistry) -> None:
    app = create_app(registry=registry, ui_ports=[9999])
    headers = {"Authorization": f"Bearer {app.state.token}"}
    with TestClient(app, base_url="http://localhost") as c:
        ok = c.post(
            "/api/actions/system.info",
            json={},
            headers={**headers, "Origin": "http://localhost:9999"},
        )
        old = c.post(
            "/api/actions/system.info",
            json={},
            headers={**headers, "Origin": "http://localhost:5173"},
        )
    assert ok.status_code == 200 and old.status_code == 403


def test_ui_ports_env_is_parsed_and_validated(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STUDIOLO_UI_PORTS", "7000, 7001")
    assert ui_ports_from_env() == (7000, 7001)
    monkeypatch.setenv("STUDIOLO_UI_PORTS", "abc")
    with pytest.raises(ValueError, match="STUDIOLO_UI_PORTS"):
        ui_ports_from_env()
    monkeypatch.setenv("STUDIOLO_UI_PORTS", "70000")
    with pytest.raises(ValueError, match="outside"):
        ui_ports_from_env()
    monkeypatch.delenv("STUDIOLO_UI_PORTS")
    assert ui_ports_from_env() == (5173, 4173)
