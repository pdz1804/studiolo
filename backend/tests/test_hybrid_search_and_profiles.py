"""Hybrid search with a stand-in embedder (ADR 0008 columns) and model-profile resolution."""

import math
from collections.abc import Iterator
from pathlib import Path

import pytest
from keyring.errors import KeyringError, NoKeyringError
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.openai import OpenAIChatModel
from sqlalchemy import text
from tests.lib_helpers import call

from studiolo.agents import profiles
from studiolo.api.app import default_registry
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.kernel import EmbeddingWorker, Kernel
from studiolo.storage.paths import StudioloHome

AXES = ("cat", "dog", "car", "fruit")
SYNONYMS = {"feline": "cat", "kitten": "cat", "puppy": "dog", "vehicle": "car", "apple": "fruit"}


class AxisEmbedder:
    """Maps words to one of four axes, so 'feline' lands next to 'cat' without sharing a token."""

    def __init__(self, model_id: str = "axis-v1", fail: bool = False) -> None:
        self.model_id = model_id
        self.fail = fail

    def embed(self, texts: list[str]) -> list[list[float]]:
        if self.fail:
            raise RuntimeError("model crashed")
        out: list[list[float]] = []
        for item in texts:
            vector = [0.05] * len(AXES)  # a little mass everywhere keeps every vector non-zero
            for word in item.lower().replace(".", " ").split():
                axis = SYNONYMS.get(word, word)
                if axis in AXES:
                    vector[AXES.index(axis)] += 1.0
            norm = math.sqrt(sum(v * v for v in vector))
            out.append([v / norm for v in vector])
        return out


@pytest.fixture
def hybrid(isolated_home: Path) -> Iterator[Kernel]:
    kernel = Kernel(StudioloHome.resolve(), default_registry(), AxisEmbedder())
    yield kernel
    kernel.close()


def test_vectors_record_model_dim_and_normalization(hybrid: Kernel) -> None:
    call(hybrid, "library.notes.create", {"title": "Pets", "body": "A kitten sleeps."})
    EmbeddingWorker(hybrid).drain()  # vectors arrive after commit, never inside the write
    with hybrid.uow(write=False) as uow:
        row = uow.session.execute(
            text("SELECT embedding_model_id, dim, normalization, length(vector) FROM chunks")
        ).one()
    assert tuple(row) == ("axis-v1", 4, "l2", 16)  # four float32 values
    info = call(hybrid, "system.info")
    assert info.search_mode == "hybrid" and info.embedding_model == "axis-v1"


def test_semantic_match_without_a_shared_word_and_fusion_labels(hybrid: Kernel) -> None:
    cat = call(hybrid, "library.notes.create", {"title": "Pets", "body": "A kitten sleeps."})
    car = call(hybrid, "library.notes.create", {"title": "Garage", "body": "A vehicle waits."})
    assert call(hybrid, "search.query", {"q": "feline"}).hits == []  # nothing embedded yet
    assert EmbeddingWorker(hybrid).drain() == 2
    semantic = call(hybrid, "search.query", {"q": "feline"})
    assert semantic.mode == "hybrid"
    assert semantic.hits[0].note_id == cat.id and semantic.hits[0].origin == "vector"
    both = call(hybrid, "search.query", {"q": "kitten"}).hits
    assert both[0].note_id == cat.id and both[0].origin == "both"
    assert {h.note_id for h in both} == {cat.id, car.id}  # the vector side ranks everything
    assert both[0].score > both[1].score


def test_a_different_model_never_mixes_with_old_vectors(
    hybrid: Kernel, isolated_home: Path
) -> None:
    note = call(hybrid, "library.notes.create", {"title": "Pets", "body": "A kitten sleeps."})
    EmbeddingWorker(hybrid).drain()
    hybrid.close()
    other = Kernel(StudioloHome.resolve(), default_registry(), AxisEmbedder("axis-v2"))
    try:
        stale = call(other, "search.query", {"q": "feline"})
        assert stale.mode == "hybrid" and stale.hits == []  # old vectors are not comparable
        call(
            other, "library.notes.update",
            {"id": str(note.id), "expected_hash": note.content_hash, "body": "A kitten naps."},
        )  # fmt: skip
        assert EmbeddingWorker(other).drain() == 1  # the sweep re-embeds with the new model
        assert call(other, "search.query", {"q": "feline"}).hits[0].note_id == note.id
        with other.uow(write=False) as uow:
            models = uow.session.execute(
                text("SELECT DISTINCT embedding_model_id FROM chunks")
            ).all()
        assert [m[0] for m in models] == ["axis-v2"]
    finally:
        other.close()


def test_a_failing_embedder_never_blocks_saving_and_search_says_keyword(
    isolated_home: Path,
) -> None:
    kernel = Kernel(StudioloHome.resolve(), default_registry(), AxisEmbedder(fail=True))
    try:
        note = call(kernel, "library.notes.create", {"title": "Pets", "body": "A kitten sleeps."})
        assert EmbeddingWorker(kernel).drain() == 0  # a broken model never loops or raises
        result = call(kernel, "search.query", {"q": "kitten"})
        assert result.mode == "keyword" and [h.note_id for h in result.hits] == [note.id]
    finally:
        kernel.close()


# --- profiles ---------------------------------------------------------------------------------
ENV = {"STUDIOLO_FAST_PROVIDER": "openai", "STUDIOLO_FAST_MODEL": "gpt-test"}


def test_profile_needs_provider_and_model() -> None:
    with pytest.raises(AppError) as err:
        profiles.load_profile("fast", {})
    assert (
        err.value.code is ErrorCode.MODEL_UNAVAILABLE and "STUDIOLO_FAST_MODEL" in err.value.message
    )
    with pytest.raises(AppError) as unknown:
        profiles.load_profile("fast", {**ENV, "STUDIOLO_FAST_PROVIDER": "nope"})
    assert unknown.value.code is ErrorCode.MODEL_UNAVAILABLE
    loaded = profiles.load_profile(
        "fast", {**ENV, "STUDIOLO_FAST_BASE_URL": " http://localhost:11434/v1 "}
    )
    assert (loaded.provider, loaded.model, loaded.base_url) == (
        "openai",
        "gpt-test",
        "http://localhost:11434/v1",
    )


def test_key_comes_from_the_keychain_first_then_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = {"openai-api-key": "from-keychain"}
    monkeypatch.setattr(profiles.keyring, "get_password", lambda service, user: store.get(user))
    env = {"OPENAI_API_KEY": "from-env"}
    assert profiles.find_api_key("openai", env) == "from-keychain"
    store.clear()
    assert profiles.find_api_key("openai", env) == "from-env"
    assert (
        profiles.find_api_key("openai", {"STUDIOLO_OPENAI_API_KEY": "specific", **env})
        == "specific"
    )
    assert profiles.find_api_key("anthropic", env) is None


def test_a_missing_keychain_backend_falls_back_to_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def broken(_service: str, _user: str) -> str:
        raise NoKeyringError("no backend")

    monkeypatch.setattr(profiles.keyring, "get_password", broken)
    assert profiles.find_api_key("anthropic", {"ANTHROPIC_API_KEY": "env-key"}) == "env-key"


def test_resolve_model_builds_the_right_client_or_explains(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(profiles.keyring, "get_password", lambda *_: None)
    with pytest.raises(AppError) as err:
        profiles.resolve_model(profiles.ModelProfile("fast", "openai", "m"), {})
    assert err.value.code is ErrorCode.MODEL_UNAVAILABLE and "set-key openai" in err.value.message
    openai = profiles.resolve_model(
        profiles.ModelProfile("fast", "openai", "gpt-test"),
        {"OPENAI_API_KEY": "k"},
        thinking=True,
    )
    assert isinstance(openai, FallbackModel)  # asks for a summary, retries without a refused one
    assert openai.models[0].model_name == "gpt-test"
    claude = profiles.resolve_model(
        profiles.ModelProfile("fast", "anthropic", "claude-test"), {"ANTHROPIC_API_KEY": "k"}
    )
    assert isinstance(claude, AnthropicModel)
    local = profiles.resolve_model(
        profiles.ModelProfile("fast", "openai", "llama", "http://localhost:11434/v1"), {}
    )
    assert isinstance(local, OpenAIChatModel)  # a local server needs no key


def test_store_api_key_wraps_keychain_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    saved: list[tuple[str, str, str]] = []
    monkeypatch.setattr(profiles.keyring, "set_password", lambda s, u, k: saved.append((s, u, k)))
    profiles.store_api_key("openai", "sk-test")
    assert saved == [("studiolo", "openai-api-key", "sk-test")]

    def refuse(*_args: str) -> None:
        raise KeyringError("locked")

    monkeypatch.setattr(profiles.keyring, "set_password", refuse)
    with pytest.raises(AppError) as err:
        profiles.store_api_key("openai", "sk-test")
    assert err.value.code is ErrorCode.MODEL_UNAVAILABLE
