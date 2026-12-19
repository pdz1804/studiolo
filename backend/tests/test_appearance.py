"""The saved look: defaults, validation, database persistence, API path and served page."""

import re
import shutil
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from tests.conftest import LiveServer
from tests.lib_helpers import call, dump

from studiolo.api.static import appearance_values, inject_appearance
from studiolo.contracts.appearance import Appearance
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import Kernel
from studiolo.storage.database import Database
from studiolo.storage.migrate import MIGRATIONS_DIR, current_revision, head_revision, migrate
from studiolo.storage.paths import StudioloHome

DEFAULT_LOOK = {
    "theme": "oli",
    "ink": "tim",
    "title_font": "hand",
    "text_font": "sans",
    "text_size": "m",
    "spacing": "c",
    "grid_paper": "on",
}
CHOSEN_LOOK = {
    "theme": "nga",
    "ink": "xanh",
    "title_font": "sans",
    "text_font": "serif",
    "text_size": "l",
    "spacing": "t",
    "grid_paper": "off",
}
APP_SETTING = "settings.appearance"
LOOK_ATTRS = {
    "theme": "data-theme",
    "ink": "data-ink",
    "title_font": "data-title-font",
    "text_font": "data-text-font",
    "text_size": "data-text-size",
    "spacing": "data-spacing",
    "grid_paper": "data-grid-paper",
}


def _html_attrs(page: str) -> dict[str, str]:
    tag = re.search(r"<html\b[^>]*>", page, re.IGNORECASE)
    assert tag is not None
    return dict(re.findall(r'(data-[a-z-]+)="([^"]*)"', tag.group(0)))


def _expected_attrs(look: dict[str, str]) -> dict[str, str]:
    return {attr: look[field] for field, attr in LOOK_ATTRS.items()}


def test_original_look_is_the_default(kernel: Kernel) -> None:
    assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK


def test_saved_look_is_read_back(kernel: Kernel) -> None:
    assert dump(call(kernel, "settings.appearance.set", CHOSEN_LOOK)) == CHOSEN_LOOK
    assert dump(call(kernel, "settings.appearance.get")) == CHOSEN_LOOK


def test_empty_set_input_returns_to_the_original_look(kernel: Kernel) -> None:
    call(kernel, "settings.appearance.set", CHOSEN_LOOK)
    assert dump(call(kernel, "settings.appearance.set", {})) == DEFAULT_LOOK
    assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK


def test_http_actions_save_and_read_the_look(client: TestClient) -> None:
    res = client.post("/api/actions/settings.appearance.set", json=CHOSEN_LOOK)
    assert res.status_code == 200 and res.json() == CHOSEN_LOOK
    read = client.post("/api/actions/settings.appearance.get", json={})
    assert read.status_code == 200 and read.json() == CHOSEN_LOOK

    bad = client.post("/api/actions/settings.appearance.set", json={"theme": "neon"})
    assert bad.status_code == 422 and bad.json()["code"] == "invalid_input"
    assert client.post("/api/actions/settings.appearance.get", json={}).json() == CHOSEN_LOOK


@pytest.mark.parametrize(
    "bad",
    [
        {"theme": "neon"},
        {"ink": "pink"},
        {"title_font": "comic"},
        {"text_font": "mono"},
        {"text_size": "xl"},
        {"spacing": "wide"},
        {"grid_paper": "maybe"},
        {"text_size": 4},
    ],
)
def test_unknown_look_choices_are_refused(kernel: Kernel, bad: dict[str, object]) -> None:
    with pytest.raises(AppError) as err:
        call(kernel, "settings.appearance.set", bad)
    assert err.value.code is ErrorCode.INVALID_INPUT
    assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK


def test_saving_the_look_emits_the_changed_event(kernel: Kernel) -> None:
    call(kernel, "settings.appearance.set", CHOSEN_LOOK)
    events = [
        event for event in kernel.bus.fetch_after(0) if event.topic == "settings.appearance_changed"
    ]
    assert events and events[-1].payload == CHOSEN_LOOK


def test_appearance_actions_are_not_agent_tools(kernel: Kernel) -> None:
    names = [spec.name for spec in kernel.registry.for_surface(Surface.AGENT)]
    assert not any(name.startswith("settings.appearance.") for name in names)


def test_saving_the_look_keeps_other_app_settings(kernel: Kernel) -> None:
    call(kernel, "memory.settings.set", {"ask_before_remembering": False})
    call(kernel, "settings.appearance.set", CHOSEN_LOOK)
    assert dump(call(kernel, "memory.settings.get")) == {"ask_before_remembering": False}


def _store_raw_appearance(kernel: Kernel, value: str) -> None:
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, 'now') "
                "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
                "updated = excluded.updated"
            ),
            {"key": APP_SETTING, "value": value},
        )


def test_a_partial_or_damaged_saved_look_still_reads(kernel: Kernel) -> None:
    _store_raw_appearance(kernel, '{"theme": "la", "text_size": "s"}')
    partial = {**DEFAULT_LOOK, "theme": "la", "text_size": "s"}
    assert dump(call(kernel, "settings.appearance.get")) == partial

    _store_raw_appearance(kernel, "{not json")
    assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK

    _store_raw_appearance(kernel, '{"theme": "neon"}')
    assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK


def test_inject_appearance_writes_and_replaces_attributes() -> None:
    page = '<!doctype html><html lang="en" data-theme="oli"><head></head></html>'
    look = Appearance.model_validate(CHOSEN_LOOK)
    out = inject_appearance(page, look)
    tag = re.search(r"<html\b[^>]*>", out, re.IGNORECASE)
    assert tag is not None
    assert tag.group(0).count("data-theme=") == 1
    assert 'lang="en"' in tag.group(0)
    assert _html_attrs(out) == appearance_values(look)
    assert inject_appearance("no html element", look) == "no html element"


def test_an_older_database_upgrades_and_uses_the_default_look(
    registry, isolated_home: Path
) -> None:
    isolated_home.mkdir(parents=True, exist_ok=True)
    scripts = isolated_home.parent / "migrations-0011"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    for script in (scripts / "versions").glob("*.py"):
        if script.name[:4] > "0011":
            script.unlink()
    db = Database(isolated_home / "studiolo.db")
    try:
        migrate(db.engine, db.path, isolated_home / "backups", scripts)
        assert current_revision(db.engine) == "0011"
        with db.engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO chat_threads (id, title, agent_id, created, updated) "
                "VALUES ('old', 'Kept chat', 'studiolo', 'now', 'now')"
            )
    finally:
        db.dispose()

    kernel = Kernel(StudioloHome.resolve(), registry)
    try:
        assert current_revision(kernel.db.engine) == head_revision()
        assert dump(call(kernel, "settings.appearance.get")) == DEFAULT_LOOK
        call(kernel, "settings.appearance.set", CHOSEN_LOOK)
        assert dump(call(kernel, "settings.appearance.get")) == CHOSEN_LOOK
        with kernel.uow(write=False) as uow:
            assert uow.session.execute(text("SELECT id FROM chat_threads")).scalar_one() == "old"
    finally:
        kernel.close()


def test_served_page_carries_the_look_and_survives_a_server_restart(
    registry, tmp_path: Path
) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        "<title>Studiolo</title></head><body><div id=root></div></body></html>",
        encoding="utf-8",
    )

    first = LiveServer(registry, static_dir=dist)
    first.start()
    try:
        page = httpx.get(f"{first.base}/", timeout=10)
        assert page.status_code == 200
        assert _html_attrs(page.text) == _expected_attrs(DEFAULT_LOOK)
        saved = httpx.post(
            f"{first.base}/api/actions/settings.appearance.set",
            json=CHOSEN_LOOK,
            headers=first.headers,
            timeout=10,
        )
        assert saved.status_code == 200 and saved.json() == CHOSEN_LOOK
        page = httpx.get(f"{first.base}/settings/appearance", timeout=10)
        assert page.status_code == 200
        assert _html_attrs(page.text) == _expected_attrs(CHOSEN_LOOK)
    finally:
        first.stop()

    second = LiveServer(registry, static_dir=dist)
    second.start()
    try:
        page = httpx.get(f"{second.base}/", timeout=10)
        assert page.status_code == 200 and "<title>Studiolo</title>" in page.text
        assert _html_attrs(page.text) == _expected_attrs(CHOSEN_LOOK)
        read = httpx.post(
            f"{second.base}/api/actions/settings.appearance.get",
            json={},
            headers=second.headers,
            timeout=10,
        )
        assert read.status_code == 200 and read.json() == CHOSEN_LOOK
    finally:
        second.stop()
