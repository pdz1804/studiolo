"""The first-run guide state: default, persistence, validation, surface and upgrade."""

import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from tests.lib_helpers import call, dump

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import Kernel
from studiolo.storage.database import Database
from studiolo.storage.migrate import MIGRATIONS_DIR, current_revision, head_revision, migrate
from studiolo.storage.paths import StudioloHome

APP_SETTING = "settings.first_run"


def test_a_new_install_starts_with_the_guide_open(kernel: Kernel) -> None:
    assert dump(call(kernel, "settings.first_run.get")) == {"status": "open"}


def test_finished_and_dismissed_are_saved_in_the_database(kernel: Kernel) -> None:
    assert dump(call(kernel, "settings.first_run.set", {"status": "finished"})) == {
        "status": "finished"
    }
    assert dump(call(kernel, "settings.first_run.get")) == {"status": "finished"}
    call(kernel, "settings.first_run.set", {"status": "dismissed"})
    assert dump(call(kernel, "settings.first_run.get")) == {"status": "dismissed"}
    with kernel.uow(write=False) as uow:
        raw = uow.session.execute(
            text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": APP_SETTING}
        ).scalar_one()
    assert '"dismissed"' in str(raw)


def test_state_survives_a_restart(registry, isolated_home: Path) -> None:
    first = Kernel(StudioloHome.resolve(), registry)
    try:
        call(first, "settings.first_run.set", {"status": "finished"})
    finally:
        first.close()
    second = Kernel(StudioloHome.resolve(), registry)
    try:
        assert dump(call(second, "settings.first_run.get")) == {"status": "finished"}
    finally:
        second.close()


def test_unknown_state_is_refused(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        call(kernel, "settings.first_run.set", {"status": "skipped"})
    assert err.value.code is ErrorCode.INVALID_INPUT
    assert dump(call(kernel, "settings.first_run.get")) == {"status": "open"}


def test_http_actions_save_and_read_the_state(client: TestClient) -> None:
    res = client.post("/api/actions/settings.first_run.set", json={"status": "dismissed"})
    assert res.status_code == 200 and res.json() == {"status": "dismissed"}
    read = client.post("/api/actions/settings.first_run.get", json={})
    assert read.status_code == 200 and read.json() == {"status": "dismissed"}
    bad = client.post("/api/actions/settings.first_run.set", json={"status": "later"})
    assert bad.status_code == 422 and bad.json()["code"] == "invalid_input"


def test_saving_the_state_emits_the_changed_event(kernel: Kernel) -> None:
    call(kernel, "settings.first_run.set", {"status": "finished"})
    events = [
        event for event in kernel.bus.fetch_after(0) if event.topic == "settings.first_run_changed"
    ]
    assert events and events[-1].payload == {"status": "finished"}


def test_first_run_actions_are_not_agent_tools(kernel: Kernel) -> None:
    names = [spec.name for spec in kernel.registry.for_surface(Surface.AGENT)]
    assert not any(name.startswith("settings.first_run.") for name in names)


def test_saving_the_state_keeps_other_app_settings(kernel: Kernel) -> None:
    call(kernel, "settings.chat.set", {"show_thinking": False})
    call(kernel, "settings.first_run.set", {"status": "dismissed"})
    assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": False}


def test_a_damaged_saved_state_reads_as_open(kernel: Kernel) -> None:
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, 'now') "
                "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
                "updated = excluded.updated"
            ),
            {"key": APP_SETTING, "value": "{not json"},
        )
    assert dump(call(kernel, "settings.first_run.get")) == {"status": "open"}


def _scripts_up_to(tmp_path: Path, last: str) -> Path:
    scripts = tmp_path / f"migrations-{last}"
    scripts.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    for script in (scripts / "versions").glob("*.py"):
        if script.name[:4] > last:
            script.unlink()
    return scripts


def test_a_fresh_database_keeps_the_guide_open(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    try:
        migrate(db.engine, db.path, tmp_path / "backups")
        assert current_revision(db.engine) == head_revision()
        with db.engine.connect() as conn:
            assert (
                conn.exec_driver_sql(
                    "SELECT value_json FROM app_settings WHERE key = 'settings.first_run'"
                ).scalar()
                is None
            )
    finally:
        db.dispose()


def test_an_existing_database_with_data_is_not_treated_as_new(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    try:
        migrate(db.engine, db.path, tmp_path / "backups", _scripts_up_to(tmp_path, "0019"))
        with db.engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
                "updated) VALUES ('n1','notes/n1.md','Old note','accepted',0,'h','now','now')"
            )
        assert migrate(db.engine, db.path, tmp_path / "backups") is not None
        assert current_revision(db.engine) == head_revision()
        with db.engine.connect() as conn:
            raw = conn.exec_driver_sql(
                "SELECT value_json FROM app_settings WHERE key = 'settings.first_run'"
            ).scalar_one()
        assert raw == '{"status": "dismissed"}'
    finally:
        db.dispose()


def test_an_existing_database_with_only_settings_is_not_treated_as_new(tmp_path: Path) -> None:
    db = Database(tmp_path / "s.db")
    try:
        migrate(db.engine, db.path, tmp_path / "backups", _scripts_up_to(tmp_path, "0019"))
        with db.engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO app_settings (key, value_json, updated) "
                "VALUES ('settings.chat', '{\"show_thinking\": false}', 'now')"
            )
        migrate(db.engine, db.path, tmp_path / "backups")
        with db.engine.connect() as conn:
            assert (
                conn.exec_driver_sql(
                    "SELECT value_json FROM app_settings WHERE key = 'settings.first_run'"
                ).scalar_one()
                == '{"status": "dismissed"}'
            )
            assert (
                conn.exec_driver_sql(
                    "SELECT value_json FROM app_settings WHERE key = 'settings.chat'"
                ).scalar_one()
                == '{"show_thinking": false}'
            )
    finally:
        db.dispose()
