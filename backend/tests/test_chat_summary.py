"""Compaction through real chat SSE and a scripted model."""

import threading
from collections.abc import AsyncIterator, Callable
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models import ModelRequestParameters
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, DeltaToolCalls, FunctionModel
from sqlalchemy import text
from tests import test_chat_runtime, test_tool_finder
from tests.conftest import LiveServer
from tests.test_chat_ask import PICK_ONE, answer_body, asking_model, detail
from tests.test_chat_runtime import Script, ask, body_for, make_agent, new_thread
from tests.test_tool_finder import WordModel, use

from studiolo.agents.profiles import ModelProfile, context_window
from studiolo.kernel import ActionRegistry
from studiolo.modules.chat import store, summary

chat = test_chat_runtime.chat
script = test_chat_runtime.script
words = test_tool_finder.words

OLD = "old sentinel " * 900
NEW = "new subject " * 1150


def prompts(messages: list[ModelMessage]) -> str:
    return "\n".join(
        str(p.content) for m in messages for p in m.parts if isinstance(p, UserPromptPart)
    )


def refused() -> ModelHTTPError:
    return ModelHTTPError(400, "script", {"error": "context too long"})


def runs(client: TestClient, thread: str) -> list[tuple[str, str, int, int, int | None]]:
    with client.app.state.kernel.uow(write=False) as uow:  # type: ignore[union-attr]
        return [tuple(row) for row in uow.session.execute(
            text("SELECT trigger, status, input_tokens, output_tokens, last_request_input_tokens "
                 "FROM runs WHERE subject = :id ORDER BY started_at"), {"id": thread},
        )]  # fmt: skip


def phases(frames: list[object]) -> list[str]:
    return [
        f["data"]["phase"]
        for f in frames
        if isinstance(f, dict) and f["type"] == "data-chat-status"
    ]


def errors(frames: list[object]) -> list[object]:
    return [f for f in frames if isinstance(f, dict) and f["type"] == "error"]


def test_unknown_windows_and_cap() -> None:
    assert context_window(None) == 8192
    assert context_window(ModelProfile("fast", "openai", "gpt-4o")) == 128_000
    for profile in (
        ModelProfile("fast", "openai", "unlisted-model"),
        ModelProfile("fast", "openai", "gpt-4o", "https://custom.example/v1"),
        ModelProfile("fast", "openai_compatible", "gpt-4o"),
        ModelProfile("fast", "ollama", "gpt-4o"),
    ):
        assert context_window(profile) == 8192
    assert summary.compact_at(8192) == 5734
    assert summary.compact_at(400_000) == 100_000


def test_only_finished_turns_with_paired_tool_returns_can_be_cut() -> None:
    opening = ModelRequest(parts=[UserPromptPart("Look it up")])
    call = ModelResponse(parts=[
        ToolCallPart("lookup", {}, tool_call_id="a"),
        ToolCallPart("lookup", {}, tool_call_id="b"),
    ])  # fmt: skip
    result_a = ModelRequest(parts=[ToolReturnPart("lookup", "A", tool_call_id="a")])
    result_b = ModelRequest(parts=[ToolReturnPart("lookup", "B", tool_call_id="b")])
    answer = ModelResponse(parts=[TextPart("Here are both results.")])
    next_turn = ModelRequest(parts=[UserPromptPart("Thanks")])
    assert summary.whole_turn_cuts([opening, call, result_a]) == []
    assert summary.whole_turn_cuts([opening, call, result_a, result_b, answer, next_turn]) == [5]


def test_background_saves_a_summary_and_keeps_taint_and_every_message(
    chat: TestClient,
    script: Script,
) -> None:
    seen: list[str] = []

    async def stream(messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
        prompt = prompts(messages)
        seen.append(prompt)
        yield "long answer " * 2950 if prompt == "initial turn" else "Second reply."

    def summarize(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        assert not info.function_tools and "initial turn" in prompts(messages)
        return ModelResponse(parts=[TextPart("Remember the initial turn.")])

    script.model = FunctionModel(summarize, stream_function=stream)
    thread = new_thread(chat)
    store.mark_tainted(chat.app.state.kernel, UUID(thread))  # type: ignore[union-attr]
    first = ask(chat, thread, "initial turn")
    assert not phases(first) and not errors(first)
    assert [row[:2] for row in runs(chat, thread)] == [
        ("chat", "succeeded"),
        ("chat.summary", "succeeded"),
    ]
    for _, _, total_in, total_out, last_in in runs(chat, thread):
        assert total_in >= (last_in or 0) > 0 and total_out > 0
    follow_up = ask(chat, thread, "second turn")
    assert not errors(follow_up)
    assert "Remember the initial turn." in seen[-1] and "long answer" not in seen[-1]
    opened = detail(chat, thread)
    assert opened["thread"]["tainted"] is True
    assert len(opened["messages"]) == 4 and "long answer" in opened["messages"][1]["text"]


def test_background_summary_does_not_delay_the_end_of_the_answer(registry: ActionRegistry) -> None:
    started = threading.Event()
    release = threading.Event()

    async def stream(_messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
        yield "long answer " * 2950

    def summarize(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        started.set()
        assert release.wait(120), "the test never released the summary"
        return ModelResponse(parts=[TextPart("Saved summary.")])

    model = FunctionModel(summarize, stream_function=stream)
    server = LiveServer(registry, model_resolver=lambda _name: model)
    server.start()
    try:
        with httpx.Client(base_url=server.base, headers=server.headers, timeout=60) as client:
            created = client.post(
                "/api/actions/chat.threads.create", json={"agent_id": "librarian"}
            )
            created.raise_for_status()
            thread = created.json()["id"]
            response = client.post(f"/api/chat/{thread}/stream", json=body_for("initial turn"))
            assert response.text.rstrip().endswith("data: [DONE]")
            assert started.wait(60) and not release.is_set()
    finally:
        release.set()
        server.stop()


@pytest.mark.parametrize("summary_fails", [False, True])
def test_preflight_compacts_before_sending_and_retries_a_failed_summary_next_turn(
    chat: TestClient,
    script: Script,
    summary_fails: bool,
) -> None:
    seen: list[str] = []
    summary_calls = 0

    async def stream(messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
        seen.append(prompts(messages))
        yield "Reply."

    def summarize(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        nonlocal summary_calls
        summary_calls += 1
        if summary_fails and summary_calls == 1:
            raise ModelHTTPError(503, "script", "service unavailable")
        return ModelResponse(parts=[TextPart("Saved facts.")])

    script.model = FunctionModel(summarize, stream_function=stream)
    # Use a no-tool agent so the estimated cutoff depends on the test messages.
    thread = new_thread(chat, agent=make_agent(chat, "Compaction test", []))
    assert not errors(ask(chat, thread, OLD))
    second = ask(chat, thread, NEW)
    assert phases(second) == ["compacting", "answering"] and not errors(second)
    assert len(seen) == 2 and "old sentinel" not in seen[-1] and "new subject" in seen[-1]
    assert ("Saved facts." in seen[-1]) is not summary_fails
    assert "old sentinel" in detail(chat, thread)["messages"][0]["text"]
    if summary_fails:
        assert any(row[:2] == ("chat.summary", "failed") for row in runs(chat, thread))
        assert not errors(ask(chat, thread, "continue"))
        assert summary_calls >= 2 and "Saved facts." in seen[-1]


def test_early_refusal_compacts_then_drops_oldest_whole_turn_without_an_error(
    chat: TestClient,
    script: Script,
) -> None:
    seen: list[str] = []

    async def stream(messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
        prompt = prompts(messages)
        seen.append(prompt)
        if "follow up" in prompt and ("earlier turn" in prompt or "Short summary" in prompt):
            raise refused()
        yield "Answer."

    def summarize(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart("Short summary")])

    script.model = FunctionModel(summarize, stream_function=stream)
    thread = new_thread(chat)
    ask(chat, thread, "earlier turn")
    out = ask(chat, thread, "follow up")
    assert not errors(out)
    assert len(seen) == 4 and "earlier turn" in seen[1] and "Short summary" in seen[2]
    assert seen[3] == "follow up"
    assert len(detail(chat, thread)["messages"]) == 4


@pytest.mark.parametrize("tool_call", [False, True])
def test_does_not_retry_after_text_or_tool_call(
    chat: TestClient,
    script: Script,
    tool_call: bool,
) -> None:
    thread = new_thread(chat)
    script.model = FunctionModel(stream_function=asking_text)
    ask(chat, thread, "earlier turn")
    calls = 0

    async def stream(
        _messages: list[ModelMessage], _info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        nonlocal calls
        calls += 1
        if tool_call and calls == 1:
            yield {0: DeltaToolCall(name="ask_user", json_args='{"question":"Which?"}')}
        elif not tool_call:
            yield "Begun."
        raise refused()

    script.model = FunctionModel(stream_function=stream)
    assert errors(ask(chat, thread, "follow up"))
    assert calls == 1 and all(row[0] != "chat.summary" for row in runs(chat, thread))


async def asking_text(_messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
    yield "Answer."


def test_does_not_cut_a_waiting_question(chat: TestClient, script: Script) -> None:
    thread = new_thread(chat)
    script.model = FunctionModel(stream_function=asking_text)
    ask(chat, thread, "earlier turn " * 800)
    seen: list[list[ModelMessage]] = []
    script.model = asking_model(PICK_ONE, seen)
    ask(chat, thread, "ask me")
    [waiting] = detail(chat, thread)["questions"]
    before = runs(chat, thread)
    response = chat.post(
        f"/api/chat/{thread}/stream", json=answer_body(waiting["id"], choices=["Blue"])
    )
    assert "Blue" in response.text and "earlier turn" in prompts(seen[-1])
    assert all(row[0] != "chat.summary" for row in before)


@pytest.mark.parametrize("narrow_tools", [False, True])
def test_system_instructions_and_tools_leave_half_the_default(
    chat: TestClient,
    script: Script,
    words: WordModel,
    narrow_tools: bool,
    monkeypatch: pytest.MonkeyPatch,
    record_property: Callable[[str, object], None],
) -> None:
    measured: list[int] = []
    windows: list[int] = []
    original_overhead = summary.overhead
    original_threshold = summary.compact_at

    def overhead(params: ModelRequestParameters, messages: list[ModelMessage]) -> int:
        result = original_overhead(params, messages)
        measured.append(result)
        return result

    def threshold(window: int) -> int:
        windows.append(window)
        return original_threshold(window)

    monkeypatch.setattr(summary, "overhead", overhead)
    monkeypatch.setattr(summary, "compact_at", threshold)
    if narrow_tools:
        use(chat, words)

    async def inspect(_messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        assert info.function_tools
        yield "Answer."

    script.model = FunctionModel(stream_function=inspect)
    thread = new_thread(chat, agent="studiolo")
    assert not errors(ask(chat, thread, "Help me with a task and my notes."))
    assert len(windows) == 1 and 0 < measured[0] <= windows[0] // 2
    assert windows[0] == (8192 if measured[0] <= 4096 else 16384), (measured, windows)
    record_property("estimated_instruction_and_tool_tokens", measured[0])
    record_property("assumed_context_window", windows[0])
