"""Model Profiles in Settings: database storage, keychain-only keys, env override, test call."""

import json
import shutil
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models import Model
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.function import AgentInfo, FunctionModel
from sqlalchemy import text
from tests.conftest import LiveServer
from tests.lib_helpers import call, dump
from tests.memory_keyring import MemoryKeyring

from studiolo.agents import profile_store
from studiolo.agents.profile_actions import plain_failure
from studiolo.agents.profiles import (
    KEYRING_SERVICE,
    ModelProfile,
    env_profile,
    keyring_user,
    thinking_request,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.contracts.profiles import ProfileSaveInput
from studiolo.kernel import Kernel
from studiolo.storage.database import Database
from studiolo.storage.migrate import MIGRATIONS_DIR, current_revision, head_revision, migrate
from studiolo.storage.paths import StudioloHome

SECRET = "sk-test-very-secret-123"


def save(kernel: Kernel, name: str = "fast", provider: str = "openai", **extra: object) -> dict:
    """Save a profile through the action."""
    body = {"name": name, "provider": provider, "model": "gpt-test", **extra}
    return dump(call(kernel, "profiles.save", body))


def test_defaults_are_listed_unconfigured(kernel: Kernel) -> None:
    out = dump(call(kernel, "profiles.list"))
    assert [p["name"] for p in out["profiles"]] == ["fast", "deep", "offline"]
    assert all(p["source"] == "none" and not p["usable"] for p in out["profiles"])
    assert out["keys"] == {
        "anthropic": False,
        "openai": False,
        "google": False,
        "ollama": False,
        "openai_compatible": False,
    }


def test_keys_are_listed_without_any_profile(kernel: Kernel) -> None:
    call(kernel, "profiles.key.set", {"provider": "anthropic", "key": SECRET})
    listed = dump(call(kernel, "profiles.list"))
    assert listed["keys"]["anthropic"] is True
    assert listed["keys"]["openai"] is False
    assert all(p["provider"] is None for p in listed["profiles"])


def test_save_list_update_delete(kernel: Kernel) -> None:
    saved = save(kernel, temperature=0.2, max_tokens=512)
    assert saved["source"] == "database" and saved["max_tokens"] == 512
    save(kernel, "study-buddy", "ollama", base_url="http://localhost:11434/v1")
    names = [p["name"] for p in dump(call(kernel, "profiles.list"))["profiles"]]
    assert names == ["fast", "deep", "offline", "study-buddy"]
    again = save(kernel, model="gpt-other")  # upsert
    assert again["model"] == "gpt-other"
    call(kernel, "profiles.delete", {"name": "fast"})
    listed = {p["name"]: p for p in dump(call(kernel, "profiles.list"))["profiles"]}
    assert listed["fast"]["source"] == "none"  # a default stays, unconfigured
    with pytest.raises(AppError) as err:
        call(kernel, "profiles.delete", {"name": "fast"})
    assert err.value.code is ErrorCode.NOT_FOUND


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "Bad Name", "provider": "openai", "model": "m"},
        {"name": "ok", "provider": "nope", "model": "m"},
        {"name": "ok", "provider": "openai", "model": "  "},
        {"name": "ok", "provider": "openai", "model": "m", "base_url": "ftp://x"},
        {"name": "ok", "provider": "openai", "model": "m", "temperature": 9},
    ],
)
def test_save_validates_input(bad: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ProfileSaveInput.model_validate(bad)


def test_keys_go_only_to_the_keychain(kernel: Kernel, memory_keyring: MemoryKeyring) -> None:
    save(kernel)
    assert dump(call(kernel, "profiles.list"))["profiles"][0]["key_set"] is False
    out = dump(call(kernel, "profiles.key.set", {"provider": "openai", "key": SECRET}))
    assert out == {"provider": "openai", "key_set": True}
    assert memory_keyring.items[(KEYRING_SERVICE, keyring_user("openai"))] == SECRET
    listed = dump(call(kernel, "profiles.list"))
    assert listed["profiles"][0]["key_set"] is True and listed["profiles"][0]["usable"] is True
    assert listed["keys"]["openai"] is True
    # The secret is nowhere in the API output, the database, or the event log.
    assert SECRET not in json.dumps(listed)
    with kernel.uow(write=False) as uow:
        from sqlalchemy import text

        dumped = [
            str(tuple(r))
            for t in ("model_profiles", "events", "outbox", "runs")
            for r in uow.session.execute(text(f"SELECT * FROM {t}")).all()
        ]
    assert SECRET not in " ".join(dumped)
    call(kernel, "profiles.key.clear", {"provider": "openai"})
    call(kernel, "profiles.key.clear", {"provider": "openai"})  # clearing twice is fine
    cleared = dump(call(kernel, "profiles.list"))
    assert cleared["profiles"][0]["key_set"] is False
    assert cleared["keys"]["openai"] is False


def test_key_never_appears_in_the_repr_of_the_input() -> None:
    from studiolo.contracts.profiles import ProfileKeyInput

    assert SECRET not in repr(ProfileKeyInput(provider="openai", key=SECRET))


def test_database_beats_environment_and_environment_beats_nothing(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("STUDIOLO_DEEP_PROVIDER", "anthropic")
    monkeypatch.setenv("STUDIOLO_DEEP_MODEL", "claude-env")
    listed = {p["name"]: p for p in dump(call(kernel, "profiles.list"))["profiles"]}
    assert listed["deep"]["source"] == "environment" and listed["deep"]["model"] == "claude-env"
    save(kernel, "deep", "anthropic", model="claude-db")
    listed = {p["name"]: p for p in dump(call(kernel, "profiles.list"))["profiles"]}
    assert listed["deep"]["source"] == "database" and listed["deep"]["model"] == "claude-db"
    assert env_profile("nothing-here") is None


def test_build_model_says_what_is_missing(kernel: Kernel) -> None:
    with pytest.raises(AppError, match="not set up yet") as err:
        profile_store.build_model(kernel, "fast")
    assert err.value.code is ErrorCode.MODEL_UNAVAILABLE
    save(kernel)
    with pytest.raises(AppError, match="no API key"):
        profile_store.build_model(kernel, "fast")
    call(kernel, "profiles.key.set", {"provider": "openai", "key": SECRET})
    openai = profile_store.build_model(kernel, "fast", thinking=True)
    assert isinstance(openai, FallbackModel)  # OpenAI retries without a refused summary
    assert openai.models[0].model_name == "gpt-test"
    assert profile_store.build_model(kernel, "fast").model_name == "gpt-test"  # plain by default
    save(kernel, "local", "ollama", model="llama3")
    assert profile_store.build_model(kernel, "local").model_name == "llama3"
    save(kernel, "gem", "google", model="gemini-test")
    call(kernel, "profiles.key.set", {"provider": "google", "key": SECRET})
    assert profile_store.build_model(kernel, "gem").model_name == "gemini-test"


def scripted(reply: str) -> Model:
    def respond(_: list[ModelMessage], __: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart(reply)])

    return FunctionModel(respond)


def test_connection_test_succeeds_and_fails_in_plain_words(kernel: Kernel) -> None:
    kernel.model_resolver = lambda _name: scripted("ok")
    save(kernel)
    ok = dump(call(kernel, "profiles.test", {"name": "fast"}))
    assert ok["ok"] is True and ok["latency_ms"] is not None

    def broken(name: str) -> Model:
        raise AppError(ErrorCode.MODEL_UNAVAILABLE, f"no API key for '{name}' {SECRET}")

    kernel.model_resolver = broken
    bad = dump(call(kernel, "profiles.test", {"name": "fast"}))
    assert bad["ok"] is False and "no API key" in bad["message"]


def test_failure_text_hides_the_key() -> None:
    text = plain_failure(AppError(ErrorCode.MODEL_UNAVAILABLE, f"bad {SECRET} here"), (SECRET,))
    assert SECRET not in text and "[key hidden]" in text
    assert "Could not reach" in plain_failure(ConnectionError("connect failed"))
    assert "too long" in plain_failure(TimeoutError())


def test_profile_actions_are_not_agent_tools(client: TestClient, kernel: Kernel) -> None:
    for spec in kernel.registry.for_surface(Surface.AGENT):
        assert not spec.name.startswith("profiles.")
    res = client.post("/api/actions/profiles.list", json={})
    assert res.status_code == 200


# --- how much to think and showing thinking in chat -------------------------------------------
def test_profile_thinking_defaults_to_the_provider_ask(kernel: Kernel) -> None:
    assert save(kernel)["thinking"] is None


@pytest.mark.parametrize("level", ["off", "minimal", "low", "medium", "high", "xhigh", "max"])
def test_profile_thinking_is_saved_and_read_back(kernel: Kernel, level: str) -> None:
    assert save(kernel, thinking=level)["thinking"] == level
    assert dump(call(kernel, "profiles.list"))["profiles"][0]["thinking"] == level
    assert save(kernel, thinking=None)["thinking"] is None


@pytest.mark.parametrize("bad", ["always", "none", 3])
def test_unknown_profile_thinking_is_refused(bad: object) -> None:
    with pytest.raises(ValidationError):
        ProfileSaveInput.model_validate(
            {"name": "fast", "provider": "openai", "model": "m", "thinking": bad}
        )


def test_profile_thinking_is_what_chat_asks_for() -> None:
    high = ModelProfile("fast", "anthropic", "claude-test", thinking="high")
    assert dict(thinking_request(high)) == {"thinking": "high", "thinking_summary": True}
    assert dict(thinking_request(high, summary=False)) == {
        "thinking": "high",
        "thinking_summary": False,
    }
    off = ModelProfile("fast", "anthropic", "claude-test", thinking="off")
    assert dict(thinking_request(off)) == {"thinking": False}


def test_the_profile_view_says_when_a_model_cannot_turn_thinking_off(kernel: Kernel) -> None:
    saved = save(kernel, provider="anthropic", model="claude-opus-5-5", thinking="high")
    assert saved["can_turn_thinking_off"] is False
    saved = save(kernel, provider="anthropic", model="claude-opus-5", thinking="off")
    assert saved["thinking"] == "off" and saved["can_turn_thinking_off"] is True
    saved = save(kernel, provider="google", model="gemini-2.5-flash", thinking="high")
    assert saved["can_turn_thinking_off"] is False


@pytest.mark.parametrize(
    ("provider", "model"),
    [
        ("anthropic", "claude-opus-5-5"),
        ("google", "gemini-2.5-flash"),
        ("openai", "gpt-6.1-sol"),
    ],
)
def test_saving_off_for_a_model_that_always_thinks_is_refused(
    kernel: Kernel, provider: str, model: str
) -> None:
    with pytest.raises(AppError) as err:
        save(kernel, provider=provider, model=model, thinking="off")
    assert err.value.code is ErrorCode.INVALID_INPUT
    assert "thinking off" in err.value.message


def test_show_thinking_setting_defaults_to_on_and_saves(kernel: Kernel) -> None:
    assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": True}
    assert dump(call(kernel, "settings.chat.set", {"show_thinking": False})) == {
        "show_thinking": False
    }
    assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": False}
    events = [
        event for event in kernel.bus.fetch_after(0) if event.topic == "settings.chat_changed"
    ]
    assert events and events[-1].payload == {"show_thinking": False}
    assert dump(call(kernel, "settings.chat.set", {})) == {"show_thinking": True}
    assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": True}


def test_invalid_show_thinking_setting_is_refused(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        call(kernel, "settings.chat.set", {"show_thinking": "maybe"})
    assert err.value.code is ErrorCode.INVALID_INPUT
    assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": True}


def test_chat_display_actions_are_not_agent_tools(client: TestClient, kernel: Kernel) -> None:
    names = [spec.name for spec in kernel.registry.for_surface(Surface.AGENT)]
    assert not any(name.startswith("settings.chat.") for name in names)
    res = client.post("/api/actions/settings.chat.set", json={"show_thinking": False})
    assert res.status_code == 200 and res.json() == {"show_thinking": False}
    bad = client.post("/api/actions/settings.chat.set", json={"show_thinking": "maybe"})
    assert bad.status_code == 422 and bad.json()["code"] == "invalid_input"


def test_saved_profile_and_chat_display_survive_a_server_restart(
    registry, isolated_home: Path
) -> None:
    first = LiveServer(registry)
    first.start()
    try:
        saved = httpx.post(
            f"{first.base}/api/actions/profiles.save",
            json={
                "name": "fast",
                "provider": "openai",
                "model": "gpt-test",
                "thinking": "high",
            },
            headers=first.headers,
            timeout=10,
        )
        assert saved.status_code == 200 and saved.json()["thinking"] == "high"
        chat = httpx.post(
            f"{first.base}/api/actions/settings.chat.set",
            json={"show_thinking": False},
            headers=first.headers,
            timeout=10,
        )
        assert chat.status_code == 200 and chat.json() == {"show_thinking": False}
    finally:
        first.stop()

    second = LiveServer(registry)
    second.start()
    try:
        listed = httpx.post(
            f"{second.base}/api/actions/profiles.list",
            json={},
            headers=second.headers,
            timeout=10,
        )
        assert listed.status_code == 200
        fast = next(p for p in listed.json()["profiles"] if p["name"] == "fast")
        assert fast["thinking"] == "high"
        read = httpx.post(
            f"{second.base}/api/actions/settings.chat.get",
            json={},
            headers=second.headers,
            timeout=10,
        )
        assert read.status_code == 200 and read.json() == {"show_thinking": False}
    finally:
        second.stop()


def test_an_older_database_upgrades_and_keeps_profiles_and_settings(
    registry, isolated_home: Path
) -> None:
    isolated_home.mkdir(parents=True, exist_ok=True)
    scripts = isolated_home.parent / "migrations-0014"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    for script in (scripts / "versions").glob("*.py"):
        if script.name[:4] > "0014":
            script.unlink()
    db = Database(isolated_home / "studiolo.db")
    try:
        migrate(db.engine, db.path, isolated_home / "backups", scripts)
        assert current_revision(db.engine) == "0014"
        with db.engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO model_profiles (name, provider, model, temperature, updated) "
                "VALUES ('fast', 'openai', 'gpt-test', 0.2, 'now')"
            )
            conn.exec_driver_sql(
                "INSERT INTO app_settings (key, value_json, updated) "
                "VALUES ('settings.chat', '{\"show_thinking\": false}', 'now')"
            )
    finally:
        db.dispose()

    kernel = Kernel(StudioloHome.resolve(), registry)
    try:
        assert current_revision(kernel.db.engine) == head_revision()
        listed = dump(call(kernel, "profiles.list"))["profiles"]
        fast = next(p for p in listed if p["name"] == "fast")
        assert fast["thinking"] is None and fast["temperature"] == 0.2
        assert dump(call(kernel, "settings.chat.get")) == {"show_thinking": False}
        assert (
            dump(
                call(
                    kernel,
                    "profiles.save",
                    {
                        "name": "fast",
                        "provider": "openai",
                        "model": "gpt-test",
                        "temperature": 0.2,
                        "thinking": "low",
                    },
                )
            )["thinking"]
            == "low"
        )
        with kernel.uow(write=False) as uow:
            assert uow.session.execute(text("SELECT count(*) FROM model_profiles")).scalar() == 1
    finally:
        kernel.close()


def test_model_profile_dataclass_stays_compatible() -> None:
    assert ModelProfile("fast", "openai", "m").temperature is None


@pytest.mark.parametrize(
    ("provider", "model", "base_url", "expected"),
    [
        ("openai", "gpt-4o", None, True),
        ("anthropic", "claude-sonnet-5-5", None, True),
        ("anthropic", "claude-haiku-4-5", None, True),
        ("google", "gemini-3.8-flash", None, True),
        # The Google client always calls its own address, so a stored one changes nothing.
        ("google", "gemini-3.8-flash", "http://localhost:9/v1", True),
        # A hosted model the app has no record of, however like a known one its name looks.
        ("openai", "gpt-3.5-turbo", None, False),
        ("openai", "o3-mini", None, False),
        ("openai", "text-embedding-3-small", None, False),
        ("openai", "gpt-4o-unheard-of", None, False),
        ("anthropic", "claude-unheard-of", None, False),
        ("google", "gemini-unheard-of", None, False),
        # A known id counts only for its own provider.
        ("openai", "claude-sonnet-5-5", None, False),
        ("openai", "gpt-4o", "http://localhost:9/v1", False),
        ("anthropic", "claude-sonnet-5-5", "http://localhost:9/v1", False),
        ("openai_compatible", "my-model", "http://localhost:9/v1", False),
        ("ollama", "llava", None, False),
    ],
)
def test_image_reading_follows_the_model_until_the_owner_says(
    kernel: Kernel, provider: str, model: str, base_url: str | None, expected: bool
) -> None:
    saved = dump(
        call(
            kernel,
            "profiles.save",
            {"name": "fast", "provider": provider, "model": model, "base_url": base_url},
        )
    )
    assert saved["can_read_images"] is expected
    assert saved["can_read_images_set"] is None


@pytest.mark.parametrize(
    ("provider", "model", "base_url", "choice"),
    [
        ("openai_compatible", "my-model", "http://localhost:9/v1", True),
        ("openai", "gpt-4o", None, False),
    ],
)
def test_the_owners_choice_about_images_wins(
    kernel: Kernel, provider: str, model: str, base_url: str | None, choice: bool
) -> None:
    body = {"name": "fast", "provider": provider, "model": model, "base_url": base_url}
    call(kernel, "profiles.save", {**body, "can_read_images": choice})
    view = dump(call(kernel, "profiles.list"))["profiles"][0]
    assert (view["can_read_images"], view["can_read_images_set"]) == (choice, choice)
    # A save that does not mention it keeps the choice while the model is the same one.
    kept = dump(call(kernel, "profiles.save", {**body, "temperature": 0.5}))
    assert kept["can_read_images_set"] is choice
    # Sending "no choice" hands the question back to the catalogue.
    cleared = dump(call(kernel, "profiles.save", {**body, "can_read_images": None}))
    assert cleared["can_read_images_set"] is None


@pytest.mark.parametrize("change", [{"model": "other-model"}, {"provider": "ollama"}])
def test_a_new_model_or_provider_drops_the_owners_choice(
    kernel: Kernel, change: dict[str, str]
) -> None:
    body = {
        "name": "fast",
        "provider": "openai_compatible",
        "model": "my-model",
        "base_url": "http://localhost:9/v1",
    }
    call(kernel, "profiles.save", {**body, "can_read_images": True})
    saved = dump(call(kernel, "profiles.save", {**body, **change}))
    assert saved["can_read_images_set"] is None
    assert saved["can_read_images"] is False
