"""Thinking: what each provider is asked for, what reaches the browser, and old chats."""

import asyncio
import json
import threading
from collections.abc import AsyncIterator
from typing import Any

import httpx
import httpx2
import pytest
from openai import AsyncOpenAI
from pydantic_ai import Agent
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ThinkingPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, DeltaThinkingPart, FunctionModel
from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel
from pydantic_ai.providers.openai import OpenAIProvider
from tests.conftest import LiveServer
from tests.test_chat_runtime import body_for

from studiolo.agents import profiles
from studiolo.agents.profiles import ModelProfile
from studiolo.kernel import ActionRegistry

# --- what each provider is asked for ----------------------------------------------------------


def _settings(provider: str, **kw: Any) -> dict[str, Any]:
    return dict(profiles.model_settings(ModelProfile("fast", provider, "m", **kw)) or {})


def test_openai_and_google_are_asked_for_a_summary_only() -> None:
    assert _settings("openai") == {"thinking_summary": True}
    assert _settings("google") == {"thinking_summary": True}
    # sampling limits stay alongside
    assert _settings("openai", temperature=0.2, max_tokens=500) == {
        "temperature": 0.2, "max_tokens": 500, "thinking_summary": True,
    }  # fmt: skip


def test_anthropic_thinking_budget_leaves_room_for_the_answer() -> None:
    assert _settings("anthropic")["thinking"] == "medium"  # no cap set: the model's own maximum
    assert _settings("anthropic", max_tokens=20_000)["thinking"] == "medium"
    assert _settings("anthropic", max_tokens=4_096)["thinking"] == "low"  # 2048 budget, 2048 left
    assert _settings("anthropic", max_tokens=2_048)["thinking"] == "minimal"
    small = _settings("anthropic", max_tokens=1_500)
    assert "thinking" not in small and "thinking_summary" not in small  # too small to think in
    assert small == {"max_tokens": 1_500}


def test_nothing_is_asked_where_the_server_is_not_the_providers_own() -> None:
    assert profiles.model_settings(ModelProfile("fast", "ollama", "qwen")) is None
    assert (
        profiles.model_settings(ModelProfile("fast", "openai_compatible", "m", "http://x/v1"))
        is None
    )
    assert profiles.model_settings(ModelProfile("fast", "openai", "m", "http://x/v1")) is None
    assert profiles.model_settings(ModelProfile("fast", "anthropic", "m", "http://x")) is None


def test_openai_uses_responses_and_everything_else_stays_on_chat_completions() -> None:
    env = {"OPENAI_API_KEY": "k"}
    assert isinstance(
        profiles.resolve_model(ModelProfile("fast", "openai", "gpt-6.1-sol"), env),
        OpenAIResponsesModel,
    )
    assert isinstance(
        profiles.resolve_model(ModelProfile("fast", "ollama", "qwen"), env), OpenAIChatModel
    )
    custom = profiles.resolve_model(ModelProfile("fast", "openai", "m", "http://x/v1"), env)
    assert isinstance(custom, OpenAIChatModel)
    compatible = ModelProfile("fast", "openai_compatible", "m", "http://x/v1")
    assert isinstance(profiles.resolve_model(compatible, env), OpenAIChatModel)


def _capturing_model(model: str) -> tuple[OpenAIResponsesModel, list[dict[str, Any]]]:
    """A Responses model whose HTTP calls are recorded and refused (nothing leaves the process)."""
    bodies: list[dict[str, Any]] = []

    def refuse(request: httpx2.Request) -> httpx2.Response:
        bodies.append(json.loads(request.content))
        return httpx2.Response(400, json={"error": {"message": "test stop", "type": "x"}})

    client = AsyncOpenAI(
        api_key="k", http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(refuse)),
        max_retries=0,
    )  # fmt: skip
    return OpenAIResponsesModel(model, provider=OpenAIProvider(openai_client=client)), bodies


async def _request_body(model: str, history: list[ModelMessage] | None = None) -> dict[str, Any]:
    llm, bodies = _capturing_model(model)
    agent = Agent(
        llm, model_settings=profiles.model_settings(ModelProfile("fast", "openai", model))
    )
    with pytest.raises(Exception, match="test stop"):
        await agent.run("hello", message_history=history)
    assert len(bodies) == 1
    return bodies[0]


def test_a_reasoning_model_gets_a_summary_and_a_plain_model_is_left_alone() -> None:
    reasoning = asyncio.run(_request_body("gpt-6.1-sol"))
    assert reasoning["reasoning"]["summary"] == "auto"
    plain = asyncio.run(_request_body("gpt-4.1"))
    assert "reasoning" not in plain  # gpt-4.1 would refuse a reasoning block


# --- an old chat carries on --------------------------------------------------------------------


def _old_history() -> list[ModelMessage]:
    """What a thread saved before the Responses API holds: chat-completions style messages."""
    return [
        ModelRequest(parts=[UserPromptPart("what is a mind map?")]),
        ModelResponse(
            parts=[
                ThinkingPart(
                    "an old reasoning trace", id="rs_other", signature="sig-from-elsewhere"
                ),
                TextPart("A diagram of ideas."),
            ],
            provider_name="anthropic",
            model_name="claude-old",
        ),
        ModelRequest(parts=[UserPromptPart("and a flashcard?")]),
        ModelResponse(parts=[TextPart("A prompt and an answer.")], provider_name="openai"),
    ]


def test_old_history_is_sent_through_the_responses_model_without_foreign_reasoning() -> None:
    body = asyncio.run(_request_body("gpt-6.1-sol", _old_history()))
    kinds = [item.get("type", "message") for item in body["input"]]
    assert "reasoning" not in kinds  # another provider's thinking is not replayed to OpenAI
    texts = json.dumps(body["input"])
    assert "A diagram of ideas." in texts and "A prompt and an answer." in texts
    assert body["input"][-1]["role"] == "user"


def test_old_history_continues_a_turn_on_any_model() -> None:
    seen: list[list[ModelMessage]] = []

    def answer(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        seen.append(messages)
        return ModelResponse(parts=[TextPart("carried on")])

    result = Agent(FunctionModel(answer)).run_sync("next?", message_history=_old_history())
    assert result.output == "carried on" and len(seen[0]) == 5


# --- the thinking reaches the browser while the model is still going ----------------------------


def test_first_thinking_chunk_reaches_the_client_before_the_model_finishes(
    registry: ActionRegistry,
) -> None:
    release = threading.Event()

    async def stream(
        _m: list[ModelMessage], _i: AgentInfo
    ) -> AsyncIterator[str | dict[int, DeltaThinkingPart]]:
        yield {0: DeltaThinkingPart(content="Weighing the question. ")}
        await asyncio.to_thread(release.wait, 20)  # held until the test saw the thinking
        yield "The answer."

    def never_batch(_m: list[ModelMessage], _i: AgentInfo) -> ModelResponse:
        raise AssertionError("a streamed run must not use the batch path")

    model = FunctionModel(never_batch, stream_function=stream)
    server = LiveServer(registry, model_resolver=lambda _name: model)
    server.start()
    try:
        thread = httpx.post(
            f"{server.base}/api/actions/chat.threads.create", json={"agent_id": "librarian"},
            headers=server.headers, timeout=10,
        ).json()["id"]  # fmt: skip
        seen: list[str] = []
        with httpx.stream(
            "POST", f"{server.base}/api/chat/{thread}/stream", json=body_for("hi"),
            headers=server.headers, timeout=30,
        ) as res:  # fmt: skip
            assert res.status_code == 200
            lines = res.iter_lines()
            for line in lines:
                if not line.startswith("data: ") or line == "data: [DONE]":
                    continue
                chunk = json.loads(line[6:])
                seen.append(chunk["type"])
                if chunk["type"] == "reasoning-delta":
                    assert chunk["delta"] == "Weighing the question. "
                    assert not release.is_set()  # the model has NOT finished yet
                    release.set()
                    break
            rest = [json.loads(ln[6:]) for ln in lines if ln.startswith("data: {")]
        assert "reasoning-start" in seen
        assert any(c["type"] == "text-delta" and c["delta"] == "The answer." for c in rest)
    finally:
        release.set()
        server.stop()
