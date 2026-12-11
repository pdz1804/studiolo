"""The model list in Settings: which models are offered, with which key, and plain-word failures."""

import json
from types import SimpleNamespace

import httpx2
import openai
import pytest
from tests.lib_helpers import call, dump
from tests.memory_keyring import MemoryKeyring

from studiolo.agents import model_catalog
from studiolo.agents.model_catalog import catalog_failure, fetch_models, key_was_rejected
from studiolo.agents.profiles import KEYRING_SERVICE, keyring_user
from studiolo.contracts.permissions import Surface
from studiolo.contracts.profiles import CatalogModel, ProfileModelsInput
from studiolo.kernel import Kernel

SAVED = "sk-saved-secret-123"
TYPED = "sk-typed-secret-456"
NAME = "profiles.models.list"


@pytest.fixture(autouse=True)
def no_keys_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """A developer's own provider keys must not change what these tests see."""
    for provider in ("OPENAI", "ANTHROPIC", "GOOGLE"):
        monkeypatch.delenv(f"{provider}_API_KEY", raising=False)
        monkeypatch.delenv(f"STUDIOLO_{provider}_API_KEY", raising=False)


def recording(seen: list[tuple[str, str | None, str | None]]):
    """A catalog that notes what it was asked with."""

    def catalog(provider: str, key: str | None, base_url: str | None) -> list[CatalogModel]:
        seen.append((provider, key, base_url))
        return [CatalogModel(id="m-1", label="Model one")]

    return catalog


class ProviderError(Exception):
    """An SDK error: `status_code` (OpenAI, Anthropic) or `code` (Google), and a leaky message."""

    def __init__(self, **attrs: object) -> None:
        super().__init__(f"Incorrect API key provided: {TYPED}")
        for name, value in attrs.items():
            setattr(self, name, value)


def test_nothing_is_asked_without_a_key(kernel: Kernel) -> None:
    seen: list[tuple[str, str | None, str | None]] = []
    kernel.model_catalog = recording(seen)
    nothing = {"models": [], "key_set": False, "message": None, "key_rejected": False}
    assert dump(call(kernel, NAME, {"provider": "openai"})) == nothing
    google = {"provider": "google", "base_url": "https://proxy.example"}
    assert dump(call(kernel, NAME, google)) == nothing
    assert seen == []


def test_the_saved_key_is_used_and_a_typed_key_wins_but_is_never_stored(
    kernel: Kernel, memory_keyring: MemoryKeyring
) -> None:
    seen: list[tuple[str, str | None, str | None]] = []
    kernel.model_catalog = recording(seen)
    typed = dump(call(kernel, NAME, {"provider": "openai", "key": f" {TYPED} "}))
    assert typed["models"] == [{"id": "m-1", "label": "Model one"}]
    assert typed["key_set"] is False and memory_keyring.items == {}

    memory_keyring.items[(KEYRING_SERVICE, keyring_user("openai"))] = SAVED
    saved = dump(call(kernel, NAME, {"provider": "openai"}))
    call(kernel, NAME, {"provider": "openai", "key": TYPED})
    assert [key for _, key, _ in seen] == [TYPED, SAVED, TYPED]
    assert saved["key_set"] is True and SAVED not in json.dumps(saved)
    assert memory_keyring.items == {(KEYRING_SERVICE, keyring_user("openai")): SAVED}
    assert TYPED not in repr(ProfileModelsInput(provider="openai", key=TYPED))


def test_the_saved_key_goes_only_to_a_saved_address(
    kernel: Kernel, memory_keyring: MemoryKeyring
) -> None:
    memory_keyring.items[(KEYRING_SERVICE, keyring_user("openai"))] = SAVED
    seen: list[str | None] = []

    def refuse(_provider: str, key: str | None, _base_url: str | None) -> list[CatalogModel]:
        seen.append(key)
        raise ProviderError(status_code=401)

    kernel.model_catalog = refuse
    url = "https://proxy.example/v1"
    asked = {"provider": "openai", "base_url": url}
    out = dump(call(kernel, NAME, asked))
    assert seen == [None]
    assert out["message"] == "Paste the key to use with this address."
    assert out["key_set"] is True and out["key_rejected"] is False

    call(kernel, NAME, asked | {"key": TYPED})
    call(kernel, "profiles.save", asked | {"name": "fast", "model": "m"})
    call(kernel, NAME, asked)
    assert seen == [None, TYPED, SAVED]


def test_a_local_server_needs_no_key(kernel: Kernel) -> None:
    seen: list[tuple[str, str | None, str | None]] = []
    kernel.model_catalog = recording(seen)
    call(kernel, NAME, {"provider": "ollama"})
    url = "http://localhost:1234/v1"
    call(kernel, NAME, {"provider": "openai_compatible", "base_url": f" {url} "})
    assert seen == [("ollama", None, None), ("openai_compatible", None, url)]


def test_a_rejected_key_is_reported_without_quoting_it(kernel: Kernel) -> None:
    def refuse(_provider: str, _key: str | None, _base_url: str | None) -> list[CatalogModel]:
        raise ProviderError(status_code=401)

    kernel.model_catalog = refuse
    out = dump(call(kernel, NAME, {"provider": "openai", "key": TYPED}))
    assert out["models"] == [] and out["key_rejected"] is True
    assert "rejected the key" in out["message"] and TYPED not in json.dumps(out)


@pytest.mark.parametrize(
    ("provider", "attrs", "words", "rejected"),
    [
        ("google", {"code": 400}, "rejected the key", True),
        ("openai", {"status_code": 400, "code": "bad"}, "HTTP 400", False),
        ("openai", {"status_code": 404}, "does not offer a list", False),
        ("anthropic", {"status_code": 429}, "rate limit", False),
    ],
)
def test_failures_in_plain_words(
    provider: str, attrs: dict[str, object], words: str, rejected: bool
) -> None:
    exc = ProviderError(**attrs)
    assert words in catalog_failure(provider, exc)
    assert key_was_rejected(provider, exc) is rejected


def test_network_failures_in_plain_words() -> None:
    request = httpx2.Request("GET", "http://localhost:11434/v1/models")
    down = openai.APIConnectionError(request=request)
    assert "Start it on this computer" in catalog_failure("ollama", down)
    assert "Could not reach the provider" in catalog_failure("openai", down)
    assert "too long" in catalog_failure("openai", openai.APITimeoutError(request=request))
    assert "ValueError" in catalog_failure("openai", ValueError(TYPED))


class FakeClient:
    """Stands in for an SDK client: a context manager with `models.list()`."""

    def __init__(self, listed: object, seen: dict[str, object], **options: object) -> None:
        seen.update(options)
        self.models = SimpleNamespace(list=lambda **_: listed)

    def __enter__(self) -> "FakeClient":
        return self

    def __exit__(self, *_: object) -> None:
        return None


def test_openai_offers_only_chat_models_newest_first(monkeypatch: pytest.MonkeyPatch) -> None:
    ids = ["gpt-old", "text-embedding-3-small", "gpt-new", "gpt-image-1", "whisper-1", "tts-1",
           "gpt-new-pro", "gpt-new-pro-2026-01-01", "gpt-new-codex", "omni-moderation-latest",
           "ft:gpt-old:acme:image-captions:1"]  # fmt: skip
    created = {"gpt-new": 20, "gpt-old": 10}
    data = [SimpleNamespace(id=i, created=created.get(i, 1)) for i in ids]
    seen: dict[str, object] = {}
    monkeypatch.setattr(
        "openai.OpenAI", lambda **o: FakeClient(SimpleNamespace(data=data), seen, **o)
    )
    offered = [m.id for m in fetch_models("openai", TYPED, None)]
    assert offered == ["gpt-new", "gpt-old", "ft:gpt-old:acme:image-captions:1"]
    assert seen["api_key"] == TYPED and seen["timeout"] == model_catalog.TIMEOUT_SECONDS


def test_openai_hides_voice_and_search_models_and_lists_dated_copies_last(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    newest_first = [
        "gpt-live-1.1", "gpt-9-2026-04-23", "gpt-9", "gpt-9-mini-2026-03-17", "gpt-9-mini",
        "gpt-8-search-api", "gpt-8-search-api-2025-10-14", "gpt-4o-2024-11-20", "gpt-4-0613",
        "gpt-4", "o3",
    ]  # fmt: skip
    data = [SimpleNamespace(id=m, created=100 - i) for i, m in enumerate(newest_first)]
    monkeypatch.setattr(
        "openai.OpenAI", lambda **o: FakeClient(SimpleNamespace(data=data), {}, **o)
    )
    assert [m.id for m in fetch_models("openai", TYPED, None)] == [
        "gpt-9", "gpt-9-mini", "gpt-4o-2024-11-20", "gpt-4", "o3",  # the 4o copy has no other name
        "gpt-9-2026-04-23", "gpt-9-mini-2026-03-17", "gpt-4-0613",
    ]  # fmt: skip


def test_a_local_server_shows_everything_it_serves(monkeypatch: pytest.MonkeyPatch) -> None:
    data = [SimpleNamespace(id="qwen-codex"), SimpleNamespace(id="llama3.2")]
    seen: dict[str, object] = {}
    monkeypatch.setattr(
        "openai.OpenAI", lambda **o: FakeClient(SimpleNamespace(data=data), seen, **o)
    )
    assert [m.id for m in fetch_models("ollama", None, None)] == ["qwen-codex", "llama3.2"]
    assert seen["base_url"] == "http://localhost:11434/v1"


def test_anthropic_shows_display_names(monkeypatch: pytest.MonkeyPatch) -> None:
    data = [SimpleNamespace(id="claude-x", display_name="Claude X")]
    monkeypatch.setattr(
        "anthropic.Anthropic", lambda **o: FakeClient(SimpleNamespace(data=data), {}, **o)
    )
    assert fetch_models("anthropic", TYPED, None) == [CatalogModel(id="claude-x", label="Claude X")]


def test_google_offers_text_models_by_bare_id(monkeypatch: pytest.MonkeyPatch) -> None:
    def model(name: str, action: str = "generateContent") -> SimpleNamespace:
        return SimpleNamespace(name=f"models/{name}", display_name=None, supported_actions=[action])

    listed = [
        model("gemini-x-pro"),
        model("gemini-x-pro-preview"),
        model("gemini-x-flash-image"),
        model("gemini-embedding-001", "embedContent"),
    ]
    monkeypatch.setattr("google.genai.Client", lambda **o: FakeClient(listed, {}, **o))
    offered = [m.id for m in fetch_models("google", TYPED, None)]
    assert offered == ["gemini-x-pro", "gemini-x-pro-preview"]


def test_agents_cannot_ask_for_the_list(kernel: Kernel) -> None:
    assert kernel.registry.get(NAME).surfaces == {Surface.UI, Surface.CLI}
