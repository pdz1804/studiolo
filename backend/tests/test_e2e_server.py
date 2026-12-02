"""The loopback-capable fetcher exists only in the test-only e2e server, never in the real app."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from tests.e2e_server import require_temp_home

from studiolo.api import create_app
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.storage.paths import HOME_ENV


def test_default_app_blocks_private_addresses(isolated_home: Path) -> None:
    with TestClient(create_app(isolated_home)) as client:
        pipeline = client.app.state.capture_pipeline  # type: ignore[attr-defined]
        fetcher = pipeline._fetcher
        assert isinstance(fetcher, HttpFetcher)
        assert fetcher._allow_private is False


def test_e2e_server_refuses_a_home_outside_the_temp_dir(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv(HOME_ENV, str(Path.home() / "studiolo-real-data"))
    with pytest.raises(SystemExit, match="refusing to start"):
        require_temp_home()


def test_e2e_server_requires_an_explicit_home(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(HOME_ENV, raising=False)
    with pytest.raises(SystemExit, match="must point at a throwaway"):
        require_temp_home()


def test_e2e_server_accepts_a_temp_home(isolated_home: Path) -> None:
    assert require_temp_home() == isolated_home.resolve()


def test_the_e2e_chat_model_searches_then_answers_with_a_citation() -> None:
    from pydantic_ai import Agent
    from tests.e2e_server import ANSWER, scripted_chat_model

    agent: Agent[None, str] = Agent(scripted_chat_model())

    @agent.tool_plain
    def search_query(q: str) -> str:
        return f"hits for {q}"

    result = agent.run_sync("What is ownership?")
    assert result.output == ANSWER and "[1]" in result.output
    bare: Agent[None, str] = Agent(scripted_chat_model())
    assert bare.run_sync("Reply with the single word: ok").output == "ok"
