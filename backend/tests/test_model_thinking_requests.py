"""The real requests each provider's model builds: thinking, retries, the connection test, storage.

Everything runs through a mocked transport, so the bodies are exactly what pydantic-ai would send.
"""

import asyncio
import json
from collections.abc import Callable
from typing import Any

import httpx2
import pytest
from pydantic_ai import Agent, Tool
from pydantic_ai.capabilities import ToolSearch
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import (
    ModelRequest,
    ModelResponse,
    TextPart,
    ThinkingPart,
    UserPromptPart,
)
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.providers.openai import OpenAIProvider
from tests.lib_helpers import call, dump
from tests.memory_keyring import MemoryKeyring

from studiolo.agents import profiles
from studiolo.agents.profile_actions import plain_failure
from studiolo.agents.profiles import ModelProfile
from studiolo.contracts.profiles import ThinkingLevel
from studiolo.kernel import Kernel

Handler = Callable[[dict[str, Any]], httpx2.Response]

# provider -> (the module that holds its provider class, that class, a model that thinks)
PROVIDER_CLASSES: dict[str, tuple[str, type]] = {
    "anthropic": ("pydantic_ai.providers.anthropic.AnthropicProvider", AnthropicProvider),
    "google": ("pydantic_ai.providers.google.GoogleProvider", GoogleProvider),
    "openai": ("pydantic_ai.providers.openai.OpenAIProvider", OpenAIProvider),
}
MODELS = {
    "anthropic": "claude-sonnet-4-5",
    "google": "gemini-2.5-flash",
    "openai": "gpt-6.1-sol",
}
THINKING_MENTION = "thinking.enabled.budget_tokens: Input should be greater than or equal to 1024"


def serve(monkeypatch: pytest.MonkeyPatch, provider: str, handler: Handler) -> list[dict[str, Any]]:
    """Point a provider's models at a mocked transport; returns the request bodies it received."""
    bodies: list[dict[str, Any]] = []

    def respond(request: httpx2.Request) -> httpx2.Response:
        body = json.loads(request.content)
        bodies.append(body)
        return handler(body)

    client = httpx2.AsyncClient(transport=httpx2.MockTransport(respond), timeout=30)
    path, cls = PROVIDER_CLASSES[provider]

    class Mocked(cls):  # a subclass, so pydantic-ai's own isinstance checks still hold
        def __init__(self, **_kw: Any) -> None:
            super().__init__(api_key="k", http_client=client)

    monkeypatch.setattr(path, Mocked)
    return bodies


def answer(provider: str) -> httpx2.Response:
    """A minimal good answer in the provider's own wire format."""
    if provider == "anthropic":
        return httpx2.Response(
            200,
            json={
                "id": "msg_1", "type": "message", "role": "assistant", "model": "m",
                "content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn",
                "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )  # fmt: skip
    if provider == "google":
        return httpx2.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {"role": "model", "parts": [{"text": "ok"}]},
                        "finishReason": "STOP",
                    }
                ],
                "usageMetadata": {
                    "promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2,
                },
            },
        )  # fmt: skip
    return httpx2.Response(
        200,
        json={
            "id": "resp_1", "object": "response", "created_at": 1, "model": "m",
            "status": "completed", "parallel_tool_calls": True, "tool_choice": "auto",
            "tools": [],
            "output": [
                {
                    "type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
                    "content": [{"type": "output_text", "text": "ok", "annotations": []}],
                }
            ],
            "usage": {
                "input_tokens": 1, "output_tokens": 1, "total_tokens": 2,
                "input_tokens_details": {"cached_tokens": 0},
                "output_tokens_details": {"reasoning_tokens": 0},
            },
        },
    )  # fmt: skip


def refusal(provider: str, status: int, message: str) -> httpx2.Response:
    """An error answer in the provider's own wire format."""
    if provider == "anthropic":
        return httpx2.Response(
            status,
            json={"type": "error", "error": {"type": "invalid_request_error", "message": message}},
        )
    if provider == "google":
        return httpx2.Response(
            status,
            json={"error": {"code": status, "message": message, "status": "INVALID_ARGUMENT"}},
        )
    return httpx2.Response(status, json={"error": {"message": message, "type": "x"}})


def has_thinking(provider: str, body: dict[str, Any]) -> bool:
    """Whether a request body asks for thinking or a summary of it."""
    if provider == "anthropic":
        return "thinking" in body
    if provider == "google":
        return "thinkingConfig" in body.get("generationConfig", {})
    return "summary" in body.get("reasoning", {}) or "effort" in body.get("reasoning", {})


def chat_agent(provider: str, **kw: Any) -> Agent[None, str]:
    """An agent built the way chat builds one: a model that asks for thinking, run settings."""
    if provider == "anthropic":
        kw.setdefault("max_tokens", 8_000)  # a larger default cap makes the SDK stream
    profile = ModelProfile("fast", provider, MODELS[provider], **kw)
    return Agent(
        profiles.resolve_model(profile, {f"{provider.upper()}_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )


# --- the connection test asks for no thinking ----------------------------------------------------


@pytest.mark.parametrize("provider", ["anthropic", "openai", "google"])
def test_the_connection_test_asks_for_no_thinking_and_no_summary(
    kernel: Kernel,
    memory_keyring: MemoryKeyring,
    monkeypatch: pytest.MonkeyPatch,
    provider: str,
) -> None:
    bodies = serve(monkeypatch, provider, lambda _b: answer(provider))
    save = {"name": "fast", "provider": provider, "model": MODELS[provider]}
    call(kernel, "profiles.save", save)
    call(kernel, "profiles.key.set", {"provider": provider, "key": "k"})
    result = dump(call(kernel, "profiles.test", {"name": "fast"}))
    assert result["ok"] is True, result
    assert len(bodies) == 1  # the plain model: no retry wrapper in the way
    assert not has_thinking(provider, bodies[0])
    if provider == "anthropic":
        assert bodies[0]["max_tokens"] == 16
    if provider == "openai":
        assert bodies[0]["store"] is False


@pytest.mark.parametrize("provider", ["anthropic", "openai", "google"])
def test_the_connection_test_ignores_the_profiles_thinking_choice(
    kernel: Kernel,
    memory_keyring: MemoryKeyring,
    monkeypatch: pytest.MonkeyPatch,
    provider: str,
) -> None:
    bodies = serve(monkeypatch, provider, lambda _b: answer(provider))
    save = {
        "name": "fast",
        "provider": provider,
        "model": MODELS[provider],
        "thinking": "high",
    }
    call(kernel, "profiles.save", save)
    call(kernel, "profiles.key.set", {"provider": provider, "key": "k"})
    result = dump(call(kernel, "profiles.test", {"name": "fast"}))
    assert result["ok"] is True, result
    assert len(bodies) == 1
    assert not has_thinking(provider, bodies[0])


# --- what chat asks for -----------------------------------------------------------------------


def test_off_is_sent_as_each_providers_off_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    anthropic_bodies = serve(monkeypatch, "anthropic", lambda _b: answer("anthropic"))
    profile = ModelProfile("fast", "anthropic", "claude-opus-5", max_tokens=8_000, thinking="off")
    agent = Agent(
        profiles.resolve_model(profile, {"ANTHROPIC_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    asyncio.run(agent.run("hi"))
    assert anthropic_bodies[0]["thinking"] == {"type": "disabled"}

    google_bodies = serve(monkeypatch, "google", lambda _b: answer("google"))
    profile = ModelProfile("fast", "google", "gemini-2.5-flash", thinking="off")
    agent = Agent(
        profiles.resolve_model(profile, {"GOOGLE_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    asyncio.run(agent.run("hi"))
    config = google_bodies[0]["generationConfig"]["thinkingConfig"]
    assert config["thinking_budget"] == 128


@pytest.mark.parametrize(
    ("level", "max_tokens"),
    [("high", 4_096), ("medium", 4_096), ("high", 16_384), ("xhigh", 32_768)],
)
def test_anthropic_explicit_level_keeps_its_budget_below_max_tokens(
    monkeypatch: pytest.MonkeyPatch, level: ThinkingLevel, max_tokens: int
) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        budget = (body.get("thinking") or {}).get("budget_tokens")
        if budget is not None and budget >= body["max_tokens"]:
            return refusal(
                "anthropic", 400, "max_tokens must be greater than thinking.budget_tokens"
            )
        return answer("anthropic")

    bodies = serve(monkeypatch, "anthropic", handler)
    profile = ModelProfile(
        "anthropic-budget", "anthropic", "claude-sonnet-4-5",
        max_tokens=max_tokens, thinking=level,
    )  # fmt: skip
    agent = Agent(
        profiles.resolve_model(profile, {"ANTHROPIC_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    result = asyncio.run(agent.run("hi"))
    assert result.output == "ok" and len(bodies) == 1
    budget = (bodies[0].get("thinking") or {}).get("budget_tokens")
    assert budget is None or budget < max_tokens


def test_openai_explicit_level_wins_over_temperature_and_a_small_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for model, limit in [
        ("gpt-5.1", {"temperature": 0.3}),
        ("gpt-5.1", {"max_tokens": 1_000}),
        ("gpt-6.1-sol", {"temperature": 0.3}),
        ("gpt-6.1-sol", {"max_tokens": 1_000}),
    ]:
        bodies = serve(monkeypatch, "openai", lambda _b: answer("openai"))
        profile = ModelProfile("openai-explicit", "openai", model, thinking="high", **limit)
        built = profiles.resolve_model(profile, {"OPENAI_API_KEY": "k"}, thinking=True)
        agent = Agent(built, model_settings=profiles.model_settings(profile))
        asyncio.run(agent.run("hi"))
        assert (bodies[0].get("reasoning") or {}).get("effort") == "high", (model, limit)


@pytest.mark.parametrize("model", ["gemini-2.5-flash", "gemini-3-pro"])
def test_google_explicit_level_respects_a_small_output_cap(
    monkeypatch: pytest.MonkeyPatch, model: str
) -> None:
    bodies = serve(monkeypatch, "google", lambda _b: answer("google"))
    profile = ModelProfile("google-cap", "google", model, thinking="high", max_tokens=1_000)
    built = profiles.resolve_model(profile, {"GOOGLE_API_KEY": "k"})
    agent = Agent(built, model_settings=profiles.model_settings(profile))
    asyncio.run(agent.run("hi"))
    config = bodies[0]["generationConfig"].get("thinkingConfig", {})
    if model == "gemini-2.5-flash":
        assert config.get("thinking_budget", 0) < 1_000
    else:
        assert config.get("thinking_level") in (None, "MINIMAL", "LOW")


def test_profile_thinking_applies_without_summaries_when_chat_does_not_ask(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies = serve(monkeypatch, "openai", lambda _b: answer("openai"))
    profile = ModelProfile("openai-run", "openai", "gpt-5.1", thinking="high")
    built = profiles.resolve_model(profile, {"OPENAI_API_KEY": "k"})
    asyncio.run(Agent(built, model_settings=profiles.model_settings(profile)).run("hi"))
    reasoning = bodies[0].get("reasoning") or {}
    assert reasoning.get("effort") == "high"
    assert "summary" not in reasoning

    bodies = serve(monkeypatch, "google", lambda _b: answer("google"))
    profile = ModelProfile("google-run", "google", "gemini-2.5-flash", thinking="high")
    built = profiles.resolve_model(profile, {"GOOGLE_API_KEY": "k"})
    asyncio.run(Agent(built, model_settings=profiles.model_settings(profile)).run("hi"))
    config = bodies[0]["generationConfig"]["thinkingConfig"]
    assert config.get("thinking_budget") == 24_576
    assert config.get("include_thoughts") is not True


def test_chat_asks_anthropic_to_think_when_the_cap_leaves_room(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies = serve(monkeypatch, "anthropic", lambda _b: answer("anthropic"))
    asyncio.run(chat_agent("anthropic", max_tokens=20_000).run("hi"))
    assert bodies[0]["thinking"]["type"] == "enabled" and bodies[0]["max_tokens"] == 20_000


@pytest.mark.parametrize(
    "model", ["claude-sonnet-4-5", "claude-3-5-haiku-latest", "claude-sonnet-5-5"]
)
def test_a_small_cap_gets_no_thinking_on_any_anthropic_model(
    monkeypatch: pytest.MonkeyPatch, model: str
) -> None:
    bodies = serve(monkeypatch, "anthropic", lambda _b: answer("anthropic"))
    profile = ModelProfile("fast", "anthropic", model, max_tokens=2_000)
    agent = Agent(
        profiles.resolve_model(profile, {"ANTHROPIC_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    asyncio.run(agent.run("hi"))
    assert len(bodies) == 1 and "thinking" not in bodies[0] and bodies[0]["max_tokens"] == 2_000


def test_a_cap_at_the_floor_still_thinks(monkeypatch: pytest.MonkeyPatch) -> None:
    bodies = serve(monkeypatch, "anthropic", lambda _b: answer("anthropic"))
    asyncio.run(chat_agent("anthropic", max_tokens=profiles.ANTHROPIC_THINKING_FLOOR).run("hi"))
    assert "thinking" in bodies[0]


# --- a refused thinking request is retried once, without it ---------------------------------------


@pytest.mark.parametrize("provider", ["anthropic", "google"])
def test_a_refusal_that_names_thinking_is_retried_without_it(
    monkeypatch: pytest.MonkeyPatch, provider: str
) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        if has_thinking(provider, body):
            return refusal(provider, 400, THINKING_MENTION)
        return answer(provider)

    bodies = serve(monkeypatch, provider, handler)
    result = asyncio.run(chat_agent(provider).run("hi"))
    assert result.output == "ok"
    assert [has_thinking(provider, b) for b in bodies] == [True, False]


@pytest.mark.parametrize("provider", ["anthropic", "google"])
@pytest.mark.parametrize(
    ("status", "message"),
    [
        (401, "invalid x-api-key"),
        (429, "Rate limit reached."),
        (500, "The server had an error."),
        (400, "Unsupported parameter: temperature."),  # a 400 about something else
        (400, "The block is bound to a different conversation (thinking block)."),
    ],
)
def test_every_other_failure_surfaces_after_one_request(
    monkeypatch: pytest.MonkeyPatch, provider: str, status: int, message: str
) -> None:
    bodies = serve(monkeypatch, provider, lambda _b: refusal(provider, status, message))
    with pytest.raises(ModelHTTPError) as err:
        asyncio.run(chat_agent(provider).run("hi"))
    assert err.value.status_code == status
    # The SDK may repeat a 429 or 500 itself; none of those is the request without thinking.
    assert all(has_thinking(provider, b) for b in bodies)
    if status in (400, 401):
        assert len(bodies) == 1  # the SDK does not repeat these, and neither do we


def test_a_streamed_anthropic_refusal_is_retried_too(monkeypatch: pytest.MonkeyPatch) -> None:
    bodies = serve(monkeypatch, "anthropic", lambda _b: refusal("anthropic", 400, THINKING_MENTION))

    async def go() -> None:
        async with chat_agent("anthropic").run_stream_events("hi") as events:
            async for _ in events:
                pass

    with pytest.raises(Exception):  # noqa: B017,PT011  # the second request is refused too
        asyncio.run(go())
    assert [has_thinking("anthropic", b) for b in bodies] == [True, False]


@pytest.mark.parametrize("provider", ["anthropic", "google"])
def test_a_retry_that_fails_again_shows_the_models_own_error_with_its_status(
    monkeypatch: pytest.MonkeyPatch, provider: str
) -> None:
    """A 400 that names thinking for another reason fails on both requests; say it plainly."""
    bodies = serve(
        monkeypatch,
        provider,
        lambda _b: refusal(provider, 400, "Invalid `signature` in `thinking` block"),
    )
    with pytest.raises(Exception) as err:  # noqa: PT011  # a FallbackExceptionGroup
        asyncio.run(chat_agent(provider).run("hi"))
    assert isinstance(err.value, BaseExceptionGroup)
    assert [has_thinking(provider, b) for b in bodies] == [True, False]
    assert plain_failure(err.value) == "The provider answered with an error (HTTP 400)."


def test_plain_failure_describes_a_group_by_its_last_error() -> None:
    first = ModelHTTPError(400, "m", {"error": "thinking"})
    last = ModelHTTPError(401, "m", {"error": "bad key"})
    group = ExceptionGroup("both failed", [first, last])
    assert plain_failure(group) == plain_failure(last)
    assert "rejected the key" in plain_failure(ExceptionGroup("n", [ExceptionGroup("x", [last])]))


# --- a refusal is remembered until the app restarts ---------------------------------------------


@pytest.mark.parametrize(
    ("provider", "message"),
    [
        ("anthropic", THINKING_MENTION),
        ("google", THINKING_MENTION),
        ("openai", "Your organization must be verified to generate reasoning summaries."),
    ],
)
def test_after_one_refusal_the_next_turn_sends_one_plain_request(
    monkeypatch: pytest.MonkeyPatch, provider: str, message: str
) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        return refusal(provider, 400, message) if has_thinking(provider, body) else answer(provider)

    bodies = serve(monkeypatch, provider, handler)
    asyncio.run(chat_agent(provider).run("hi"))
    assert [has_thinking(provider, b) for b in bodies] == [True, False]
    bodies.clear()
    asyncio.run(chat_agent(provider).run("and again"))  # a fresh turn, as chat builds it
    assert [has_thinking(provider, b) for b in bodies] == [False]
    profiles.forget_refusals()  # what a restart does
    bodies.clear()
    asyncio.run(chat_agent(provider).run("after a restart"))
    assert [has_thinking(provider, b) for b in bodies] == [True, False]


FIRST_REFUSAL = {
    "anthropic": "Invalid `signature` in `thinking` block",
    "google": "Invalid `signature` in `thinking` block",
    "openai": "Your organization must be verified to generate reasoning summaries.",
}


def fails_then_answers(
    monkeypatch: pytest.MonkeyPatch, provider: str
) -> tuple[list[dict[str, Any]], list[bool]]:
    """Serve a provider whose 400 names thinking on the plain request too, then heals.

    Returns the request bodies and a one-item switch: set it to False to make the provider answer.
    """
    failing = [True]

    def handler(_body: dict[str, Any]) -> httpx2.Response:
        if not failing[0]:
            return answer(provider)
        return refusal(provider, 400, FIRST_REFUSAL[provider])

    return serve(monkeypatch, provider, handler), failing


@pytest.mark.parametrize("provider", ["anthropic", "google", "openai"])
def test_a_failure_on_both_requests_is_not_remembered(
    monkeypatch: pytest.MonkeyPatch, provider: str
) -> None:
    """A one-off 400 about thinking fails the plain retry too: the next turn still asks."""
    bodies, failing = fails_then_answers(monkeypatch, provider)
    with pytest.raises(BaseExceptionGroup):
        asyncio.run(chat_agent(provider).run("hi"))
    assert [has_thinking(provider, b) for b in bodies] == [True, False]
    failing[0] = False
    bodies.clear()
    asyncio.run(chat_agent(provider).run("hi again"))
    assert [has_thinking(provider, b) for b in bodies] == [True]


@pytest.mark.parametrize("provider", ["anthropic", "google", "openai"])
def test_a_streamed_failure_on_both_requests_is_not_remembered(
    monkeypatch: pytest.MonkeyPatch, provider: str
) -> None:
    """Chat streams: when the plain stream cannot be opened either, the next turn still asks."""
    bodies, failing = fails_then_answers(monkeypatch, provider)

    async def turn() -> None:
        async with chat_agent(provider).run_stream("hi") as result:
            await result.get_output()

    with pytest.raises(BaseExceptionGroup):
        asyncio.run(turn())
    assert [has_thinking(provider, b) for b in bodies] == [True, False]
    failing[0] = False
    bodies.clear()
    asyncio.run(chat_agent(provider).run("hi again"))
    assert [has_thinking(provider, b) for b in bodies] == [True]


def test_a_refusal_remembered_after_a_streamed_plain_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        return (
            refusal("anthropic", 400, THINKING_MENTION)
            if has_thinking("anthropic", body)
            else _anthropic_stream()
        )

    bodies = serve(monkeypatch, "anthropic", handler)

    async def turn() -> None:
        async with chat_agent("anthropic").run_stream("hi") as result:
            await result.get_output()

    asyncio.run(turn())
    assert [has_thinking("anthropic", b) for b in bodies] == [True, False]
    bodies.clear()
    asyncio.run(turn())
    assert [has_thinking("anthropic", b) for b in bodies] == [False]


def refused_then_remembered(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Make the `fast` Anthropic profile refuse thinking once, so it is remembered."""

    def handler(body: dict[str, Any]) -> httpx2.Response:
        if has_thinking("anthropic", body):
            return refusal("anthropic", 400, THINKING_MENTION)
        return answer("anthropic")

    bodies = serve(monkeypatch, "anthropic", handler)
    asyncio.run(chat_agent("anthropic").run("hi"))
    bodies.clear()
    asyncio.run(chat_agent("anthropic").run("again"))
    assert [has_thinking("anthropic", b) for b in bodies] == [False]  # remembered
    bodies.clear()
    return bodies


@pytest.mark.parametrize(
    ("action", "payload"),
    [
        ("profiles.key.set", {"provider": "anthropic", "key": "new"}),
        ("profiles.key.clear", {"provider": "anthropic"}),
        ("profiles.save", {"name": "fast", "provider": "anthropic", "model": "claude-sonnet-4-5"}),
        ("profiles.delete", {"name": "fast"}),
    ],
)
def test_changing_the_profile_or_its_key_asks_for_thinking_again(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch, action: str, payload: dict[str, str]
) -> None:
    call(kernel, "profiles.save", {"name": "fast", "provider": "anthropic", "model": "m"})
    bodies = refused_then_remembered(monkeypatch)
    call(kernel, action, payload)
    asyncio.run(chat_agent("anthropic").run("after the change"))
    assert [has_thinking("anthropic", b) for b in bodies] == [True, False]


def test_changing_another_profile_or_provider_keeps_the_refusal(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    bodies = refused_then_remembered(monkeypatch)
    call(kernel, "profiles.key.set", {"provider": "openai", "key": "new"})
    call(kernel, "profiles.save", {"name": "other", "provider": "google", "model": "m"})
    asyncio.run(chat_agent("anthropic").run("unrelated change"))
    assert [has_thinking("anthropic", b) for b in bodies] == [False]


def test_a_refusal_is_remembered_for_that_profile_only(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        if has_thinking("anthropic", body):
            return refusal("anthropic", 400, THINKING_MENTION)
        return answer("anthropic")

    bodies = serve(monkeypatch, "anthropic", handler)
    asyncio.run(chat_agent("anthropic").run("hi"))
    bodies.clear()
    other = ModelProfile("other", "anthropic", MODELS["anthropic"], max_tokens=8_000)
    model = profiles.resolve_model(other, {"ANTHROPIC_API_KEY": "k"}, thinking=True)
    agent = Agent(model, model_settings=profiles.model_settings(other))
    asyncio.run(agent.run("hi"))
    assert [has_thinking("anthropic", b) for b in bodies] == [True, False]


# --- OpenAI keeps nothing, and a second turn still works ---------------------------------


def reasoning_answer(_body: dict[str, Any]) -> httpx2.Response:
    """A reasoning turn: a reasoning item (with its encrypted state) and the answer."""
    reply = json.loads(answer("openai").content)
    reply["output"].insert(
        0,
        {
            "type": "reasoning", "id": "rs_1", "encrypted_content": "ENCRYPTED-STATE",
            "summary": [{"type": "summary_text", "text": "Weighing it."}],
        },
    )  # fmt: skip
    return httpx2.Response(200, json=reply)


def test_openai_stores_nothing_on_the_first_request_or_the_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        if has_thinking("openai", body):
            return refusal(
                "openai", 400, "Your organization must be verified to generate reasoning summaries."
            )
        return answer("openai")

    bodies = serve(monkeypatch, "openai", handler)
    asyncio.run(chat_agent("openai").run("hi"))
    assert [has_thinking("openai", b) for b in bodies] == [True, False]
    assert [b["store"] for b in bodies] == [False, False]


def test_openai_finds_hidden_tools_with_our_own_search_tool(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With OpenAI's native tool search the model looped on a read tool and often never answered."""
    bodies = serve(monkeypatch, "openai", lambda _: answer("openai"))

    def hidden() -> str:
        return "found"

    def find(_ctx: Any, _queries: Any, tools: Any) -> list[str]:
        return [t.name for t in tools]

    agent = Agent(
        chat_agent("openai").model,
        tools=[Tool(hidden, defer_loading=True)],
        capabilities=[ToolSearch(strategy=find)],
    )
    asyncio.run(agent.run("hi"))
    sent = [(t["type"], t.get("name")) for t in bodies[0]["tools"]]
    assert sent == [("function", "search_tools")]


@pytest.mark.parametrize(
    ("model", "sent"),
    [
        # Reasons only when told to: without an effort there is no thinking to show.
        ("gpt-5.4-mini", {"effort": "low", "summary": "auto"}),
        # Reasons by itself: its own effort is left alone.
        ("gpt-6.1-sol", {"summary": "auto"}),
        ("gpt-4o", {}),
    ],
)
def test_openai_chat_asks_each_kind_of_model_to_think_as_it_can(
    monkeypatch: pytest.MonkeyPatch, model: str, sent: dict[str, str]
) -> None:
    bodies = serve(monkeypatch, "openai", lambda _: answer("openai"))
    built = profiles.resolve_model(
        ModelProfile("fast", "openai", model), {"OPENAI_API_KEY": "k"}, thinking=True
    )
    asyncio.run(Agent(built).run("hi"))
    reasoning = bodies[0].get("reasoning") or {}
    assert {k: v for k, v in reasoning.items() if k in ("effort", "summary")} == sent


@pytest.mark.parametrize("limit", [{"temperature": 0.2}, {"max_tokens": 300}])
def test_an_owners_limit_keeps_a_model_from_being_asked_to_think(
    monkeypatch: pytest.MonkeyPatch, limit: dict[str, Any]
) -> None:
    bodies = serve(monkeypatch, "openai", lambda _: answer("openai"))
    profile = ModelProfile("fast", "openai", "gpt-5.4-mini", **limit)
    built = profiles.resolve_model(profile, {"OPENAI_API_KEY": "k"}, thinking=True)
    asyncio.run(Agent(built, model_settings=profiles.model_settings(profile)).run("hi"))
    assert "effort" not in (bodies[0].get("reasoning") or {})
    assert bodies[0].get("temperature") == limit.get("temperature")


def test_a_refused_effort_is_retried_without_it(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(body: dict[str, Any]) -> httpx2.Response:
        if "effort" in (body.get("reasoning") or {}):
            return refusal("openai", 400, "Unsupported value: 'reasoning.effort' is not supported.")
        return answer("openai")

    bodies = serve(monkeypatch, "openai", handler)
    profile = ModelProfile("refused-effort", "openai", "gpt-5.4-mini")
    built = profiles.resolve_model(profile, {"OPENAI_API_KEY": "k"}, thinking=True)
    asyncio.run(Agent(built).run("hi"))
    assert ["effort" in (b.get("reasoning") or {}) for b in bodies] == [True, False]


def test_a_second_turn_replays_the_reasoning_by_value_not_by_stored_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies = serve(monkeypatch, "openai", reasoning_answer)
    agent = chat_agent("openai")
    first = asyncio.run(agent.run("hi"))
    asyncio.run(agent.run("and then?", message_history=first.all_messages()))
    second = bodies[1]
    assert second["store"] is False
    assert "reasoning.encrypted_content" in second["include"]  # the state comes back with the turn
    reasoning = [i for i in second["input"] if i.get("type") == "reasoning"]
    # Nothing is stored, so the item is carried whole (its encrypted state) rather than by id alone.
    assert reasoning and reasoning[0]["encrypted_content"] == "ENCRYPTED-STATE"
    assert second["input"][-1]["role"] == "user"


# --- Anthropic thinking blocks bound to the request prefix ---------------------------------------


def test_a_stale_thinking_block_is_dropped_by_pydantic_ai_not_by_our_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Chat changes its tool list per message, so a newer model may refuse an earlier block."""
    stale = "The block is bound to a different conversation. Resend without it."

    def handler(body: dict[str, Any]) -> httpx2.Response:
        if body.get("thinking", {}).get("block_binding") is None:
            return refusal("anthropic", 400, stale)
        return answer("anthropic")

    bodies = serve(monkeypatch, "anthropic", handler)
    profile = ModelProfile("fast", "anthropic", "claude-sonnet-5-5", max_tokens=8_000)
    agent = Agent(
        profiles.resolve_model(profile, {"ANTHROPIC_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    history = [
        ModelRequest(parts=[UserPromptPart("hi")]),
        ModelResponse(
            parts=[
                ThinkingPart("weighing", signature="sig", provider_name="anthropic"),
                TextPart("hello"),
            ],
            provider_name="anthropic",
            model_name="claude-sonnet-5-5",
        ),
    ]
    with pytest.warns(Warning, match="thinking"):  # pydantic-ai says it dropped the block
        result = asyncio.run(agent.run("again", message_history=history))
    assert result.output == "ok"
    assert len(bodies) == 2  # one refusal, one resend: pydantic-ai's, not a second one of ours
    assert bodies[1]["thinking"]["block_binding"] == {"prefix_mismatch_behavior": "drop_block"}


def _anthropic_stream() -> httpx2.Response:
    events = [
        ("message_start", {"type": "message_start", "message": {
            "id": "msg_1", "type": "message", "role": "assistant", "model": "m", "content": [],
            "stop_reason": None, "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1}}}),
        ("content_block_start", {"type": "content_block_start", "index": 0,
                                 "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"type": "content_block_delta", "index": 0,
                                 "delta": {"type": "text_delta", "text": "ok"}}),
        ("content_block_stop", {"type": "content_block_stop", "index": 0}),
        ("message_delta", {"type": "message_delta",
                           "delta": {"stop_reason": "end_turn", "stop_sequence": None},
                           "usage": {"output_tokens": 1}}),
        ("message_stop", {"type": "message_stop"}),
    ]  # fmt: skip
    text = "".join(f"event: {name}\ndata: {json.dumps(data)}\n\n" for name, data in events)
    return httpx2.Response(200, content=text, headers={"content-type": "text/event-stream"})


def test_a_stale_thinking_block_is_dropped_on_a_stream_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stale = "The block is bound to a different conversation. Resend without it."

    def handler(body: dict[str, Any]) -> httpx2.Response:
        if body.get("thinking", {}).get("block_binding") is None:
            return refusal("anthropic", 400, stale)
        return _anthropic_stream()

    bodies = serve(monkeypatch, "anthropic", handler)
    profile = ModelProfile("fast", "anthropic", "claude-sonnet-5-5", max_tokens=8_000)
    agent = Agent(
        profiles.resolve_model(profile, {"ANTHROPIC_API_KEY": "k"}, thinking=True),
        model_settings=profiles.model_settings(profile),
    )
    history = [
        ModelRequest(parts=[UserPromptPart("hi")]),
        ModelResponse(
            parts=[ThinkingPart("weighing", signature="sig", provider_name="anthropic")],
            provider_name="anthropic",
            model_name="claude-sonnet-5-5",
        ),
    ]

    async def go() -> None:
        async with agent.run_stream_events("again", message_history=history) as events:
            async for _ in events:
                pass

    with pytest.warns(Warning, match="thinking"):
        asyncio.run(go())
    assert [b["stream"] for b in bodies] == [True, True]
    assert bodies[1]["thinking"]["block_binding"] == {"prefix_mismatch_behavior": "drop_block"}
