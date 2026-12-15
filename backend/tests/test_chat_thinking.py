"""Thinking: what each provider is asked for, what reaches the browser, and old chats."""

import asyncio
import json
import threading
from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import httpx2
import pytest
from openai import AsyncOpenAI
from pydantic_ai import Agent
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ThinkingPart,
    UserPromptPart,
)
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.function import AgentInfo, DeltaThinkingPart, FunctionModel
from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.providers.openai import OpenAIProvider
from tests.conftest import LiveServer
from tests.test_chat_runtime import body_for

from studiolo.agents import profiles
from studiolo.agents.profiles import ModelProfile
from studiolo.kernel import ActionRegistry

# --- what each provider is asked for ----------------------------------------------------------


def _settings(provider: str, **kw: Any) -> dict[str, Any]:
    return dict(profiles.model_settings(ModelProfile("fast", provider, "m", **kw)) or {})


def _asked(provider: str, **kw: Any) -> dict[str, Any]:
    """What the provider's model asks for on every chat request (thinking lives on the model)."""
    return dict(profiles.thinking_request(ModelProfile("fast", provider, "m", **kw)))


def test_run_settings_carry_only_the_sampling_limits() -> None:
    # Thinking is on the model, so a run's settings can never override a retry without it.
    assert _settings("anthropic") == {} and _settings("google") == {} and _settings("openai") == {}
    assert _settings("openai", temperature=0.2, max_tokens=500) == {
        "temperature": 0.2, "max_tokens": 500,
    }  # fmt: skip


def test_google_and_openai_are_asked_for_a_summary() -> None:
    assert _asked("google") == {"thinking_summary": True}
    assert _asked("openai") == {"thinking_summary": True}


def test_anthropic_thinking_budget_leaves_room_for_the_answer() -> None:
    assert _asked("anthropic")["thinking"] == "medium"  # no cap set: the model's own maximum
    assert _asked("anthropic", max_tokens=20_000)["thinking"] == "medium"
    assert _asked("anthropic", max_tokens=4_096)["thinking"] == "low"  # 2048 budget, 2048 left
    # Below the floor nothing is asked, whatever the model: thinking would eat the answer's room.
    assert profiles.ANTHROPIC_THINKING_FLOOR == 4_096
    assert _asked("anthropic", max_tokens=4_095) == {}
    assert _asked("anthropic", max_tokens=1_500) == {}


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
    openai = profiles.resolve_model(
        ModelProfile("fast", "openai", "gpt-6.1-sol"), env, thinking=True
    )
    assert isinstance(openai, FallbackModel)
    # the plain model sits inside the wrapper that notes when it answered
    models = [m.wrapped if isinstance(m, WrapperModel) else m for m in openai.models]
    assert all(isinstance(m, OpenAIResponsesModel) for m in models)
    assert isinstance(
        profiles.resolve_model(ModelProfile("fast", "ollama", "qwen"), env), OpenAIChatModel
    )
    custom = profiles.resolve_model(ModelProfile("fast", "openai", "m", "http://x/v1"), env)
    assert isinstance(custom, OpenAIChatModel)
    compatible = ModelProfile("fast", "openai_compatible", "m", "http://x/v1")
    assert isinstance(profiles.resolve_model(compatible, env), OpenAIChatModel)


Handler = Callable[[dict[str, Any]], httpx2.Response]


def _serve(monkeypatch: pytest.MonkeyPatch, handler: Handler) -> list[dict[str, Any]]:
    """Point OpenAI profiles at a mocked transport; returns the request bodies it received."""
    bodies: list[dict[str, Any]] = []

    def respond(request: httpx2.Request) -> httpx2.Response:
        body = json.loads(request.content)
        bodies.append(body)
        return handler(body)

    client = AsyncOpenAI(
        api_key="k", http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(respond)),
        max_retries=0,
    )  # fmt: skip
    monkeypatch.setattr(
        "pydantic_ai.providers.openai.OpenAIProvider",
        lambda **_kw: OpenAIProvider(openai_client=client),
    )
    return bodies


def _error(status: int, message: str) -> httpx2.Response:
    return httpx2.Response(status, json={"error": {"message": message, "type": "x"}})


UNVERIFIED = "Your organization must be verified to generate reasoning summaries."


def _answer(_body: dict[str, Any]) -> httpx2.Response:
    return httpx2.Response(
        200,
        json={
            "id": "resp_1", "object": "response", "created_at": 1, "model": "m",
            "status": "completed", "parallel_tool_calls": True, "tool_choice": "auto",
            "tools": [],
            "output": [
                {
                    "type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
                    "content": [{"type": "output_text", "text": "hi there", "annotations": []}],
                }
            ],
            "usage": {
                "input_tokens": 1, "output_tokens": 1, "total_tokens": 2,
                "input_tokens_details": {"cached_tokens": 0},
                "output_tokens_details": {"reasoning_tokens": 0},
            },
        },
    )  # fmt: skip


def _summary(body: dict[str, Any]) -> str | None:
    return body.get("reasoning", {}).get("summary")


def _agent(model: str) -> Agent[None, str]:
    profile = ModelProfile("fast", "openai", model)
    return Agent(
        profiles.resolve_model(profile, {"OPENAI_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )


async def _request_body(
    monkeypatch: pytest.MonkeyPatch, model: str, history: list[ModelMessage] | None = None
) -> dict[str, Any]:
    bodies = _serve(monkeypatch, lambda _b: _error(418, "test stop"))
    with pytest.raises(Exception, match="test stop"):
        await _agent(model).run("hello", message_history=history)
    assert len(bodies) == 1
    return bodies[0]


def test_a_reasoning_model_gets_a_summary_and_a_plain_model_is_left_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reasoning = asyncio.run(_request_body(monkeypatch, "gpt-6.1-sol"))
    assert reasoning["reasoning"]["summary"] == "auto"
    plain = asyncio.run(_request_body(monkeypatch, "gpt-4.1"))
    assert "reasoning" not in plain  # gpt-4.1 would refuse a reasoning block


def test_an_unverified_organization_is_retried_once_without_the_summary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies = _serve(monkeypatch, lambda b: _error(400, UNVERIFIED) if _summary(b) else _answer(b))
    result = asyncio.run(_agent("gpt-6.1-sol").run("hello"))
    assert result.output == "hi there"
    assert [_summary(b) for b in bodies] == ["auto", None]


@pytest.mark.parametrize(
    "refusal",
    [
        _error(401, "Incorrect API key provided."),
        _error(429, "Rate limit reached."),
        _error(500, "The server had an error."),
        _error(400, "Unsupported parameter: temperature."),  # a 400 about something else
    ],
)
def test_every_other_failure_surfaces_and_is_not_retried(
    monkeypatch: pytest.MonkeyPatch, refusal: httpx2.Response
) -> None:
    bodies = _serve(monkeypatch, lambda _b: refusal)
    with pytest.raises(ModelHTTPError) as err:
        asyncio.run(_agent("gpt-6.1-sol").run("hello"))
    assert err.value.status_code == refusal.status_code
    assert len(bodies) == 1  # never retried silently


def test_a_stream_is_retried_too_when_the_summary_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies = _serve(monkeypatch, lambda _b: _error(400, UNVERIFIED))

    async def go() -> None:
        async with _agent("gpt-6.1-sol").run_stream_events("hello") as events:
            async for _ in events:
                pass

    with pytest.raises(Exception):  # noqa: B017,PT011  # the second request is refused too
        asyncio.run(go())
    assert [_summary(b) for b in bodies] == ["auto", None]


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


def test_old_history_is_sent_through_the_responses_model_without_foreign_reasoning(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    body = asyncio.run(_request_body(monkeypatch, "gpt-6.1-sol", _old_history()))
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

    # Wrapped as OpenAI profiles are: streaming must pass through the fallback untouched.
    model = FallbackModel(FunctionModel(never_batch, stream_function=stream))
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
