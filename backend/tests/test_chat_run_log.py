"""The run log of a chat: whole tool results for the owner, and a stopped answer."""

import asyncio
import json
import threading
import time
from collections.abc import AsyncIterator
from typing import Any

import anyio
import httpx
import pytest
import tests.test_chat_runtime as chat_tests
from fastapi.testclient import TestClient
from pydantic_ai import FunctionToolCallEvent, FunctionToolResultEvent
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import ModelMessage, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel
from tests.conftest import LiveServer
from tests.lib_helpers import call
from tests.test_chat_runtime import (
    Script,
    action,
    ask,
    body_for,
    make_agent,
    new_thread,
    tool_then_text,
)

from studiolo.agents import run_store
from studiolo.agents.tools import MAX_RESULT_CHARS
from studiolo.contracts.errors import AppError
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import ActionRegistry, Kernel
from studiolo.modules.chat import store
from studiolo.modules.chat.stream import _Recorder  # pyright: ignore[reportPrivateUsage]

# The chat tests' fixtures, shared by name.
chat = chat_tests.chat
script = chat_tests.script


def test_the_owner_can_open_the_whole_result_the_model_only_saw_cut(
    chat: TestClient,
    kernel: Kernel,
    script: Script,
) -> None:
    body = "paragraph of study notes. " * 2_000  # about 52,000 characters
    note = call(kernel, "library.notes.create", {"title": "Long", "body": body})
    reader = make_agent(chat, "Reader", ["library.notes.get"])

    script.model = tool_then_text([("library_notes_get", {"id": str(note.id)})], "Read it.")
    thread = new_thread(chat, reader)
    ask(chat, thread, "open the long note")
    run_id = action(chat, "chat.threads.get", {"id": thread})["messages"][-1]["run_id"]

    light = action(chat, "runs.get", {"id": run_id})
    result_step = next(s for s in light["step_log"] if s["kind"] == "tool_result")
    assert result_step["has_full"] is True and result_step["full_detail"] is None
    assert len(result_step["detail"]) <= run_store.MAX_DETAIL  # still only a preview

    opened = action(chat, "runs.get", {"id": run_id, "full_step": result_step["n"]})
    whole = next(s for s in opened["step_log"] if s["n"] == result_step["n"])["full_detail"]
    assert whole is not None and len(whole) > MAX_RESULT_CHARS  # more than the model was given
    assert json.loads(whole)["body"].startswith("paragraph of study notes.")
    assert not any(s["full_detail"] for s in opened["step_log"] if s["n"] != result_step["n"])


def test_a_short_result_keeps_no_second_copy(
    chat: TestClient,
    script: Script,
) -> None:
    script.model = tool_then_text([("search_query", {"q": "nothing"})], "None found.")
    thread = new_thread(chat)
    ask(chat, thread, "look")
    run_id = action(chat, "chat.threads.get", {"id": thread})["messages"][-1]["run_id"]
    steps = action(chat, "runs.get", {"id": run_id})["step_log"]
    assert all(s["has_full"] is False for s in steps)


def test_a_result_is_kept_up_to_the_cap_and_no_further(kernel: Kernel) -> None:
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject="s", model_profile="fast"
    )
    huge = "x" * (run_store.MAX_FULL_DETAIL + 500)
    n = run_store.record_step(kernel, run_id, "tool_result", "t", huge[:100], huge)
    detail = run_store.get_run(kernel, run_id, full_step=n)
    kept = detail.step_log[0].full_detail
    assert kept is not None and len(kept) == run_store.MAX_FULL_DETAIL
    assert kept.endswith(run_store.CUT_MARK)  # the owner can tell it was cut
    assert kept.startswith("x" * 100)
    short = run_store.record_step(kernel, run_id, "tool_result", "t", "x" * 100, "y" * 3_000)
    whole = run_store.get_run(kernel, run_id, full_step=short).step_log[1].full_detail
    assert whole == "y" * 3_000  # under the cap: kept as it came, no marker


def test_stopping_the_stream_ends_the_run_as_stopped_and_saves_no_answer(
    registry: ActionRegistry,
) -> None:
    release = threading.Event()

    async def stream(_m: list[ModelMessage], _i: AgentInfo) -> AsyncIterator[str]:
        yield "Half of an "
        await asyncio.to_thread(release.wait, 120)  # the browser stops before this ends
        yield "answer."

    def never_batch(_m: list[ModelMessage], _i: AgentInfo) -> Any:
        raise AssertionError("a streamed run must not use the batch path")

    model = FunctionModel(never_batch, stream_function=stream)
    server = LiveServer(registry, model_resolver=lambda _name: model)
    server.start()
    try:
        thread = httpx.post(
            f"{server.base}/api/actions/chat.threads.create", json={"agent_id": "librarian"},
            headers=server.headers, timeout=30,
        ).json()["id"]  # fmt: skip

        def get(name: str, body: dict[str, Any]) -> dict[str, Any]:
            res = httpx.post(
                f"{server.base}/api/actions/{name}", json=body, headers=server.headers, timeout=30
            )
            assert res.status_code == 200, res.text
            return res.json()

        with httpx.stream(
            "POST", f"{server.base}/api/chat/{thread}/stream", json=body_for("hi"),
            headers=server.headers, timeout=60,
        ) as res:  # fmt: skip
            for line in res.iter_lines():
                if line.startswith("data: ") and "text-delta" in line:
                    break  # the AI SDK's stop() closes the fetch here
        deadline = time.monotonic() + 60
        runs: list[dict[str, Any]] = []
        while time.monotonic() < deadline:
            runs = get("runs.list", {})["runs"]
            if runs and runs[0]["status"] != "running":
                break
            time.sleep(0.1)
        assert runs[0]["status"] == "stopped" and runs[0]["error"] is None
        assert runs[0]["finished_at"] is not None
        messages = get("chat.threads.get", {"id": thread})["messages"]
        assert [m["role"] for m in messages] == ["user"]  # no half answer was saved
        # The chat is free again: a stopped run does not block the next turn.
        release.set()
        again = httpx.post(
            f"{server.base}/api/chat/{thread}/stream", json=body_for("again"),
            headers=server.headers, timeout=60,
        )  # fmt: skip
        assert again.status_code == 200 and "answer." in again.text
    finally:
        release.set()
        server.stop()


# --- a run's status says how it really ended ---------------------------------------------


def _new_run(kernel: Kernel) -> _Recorder:
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject="s", model_profile="fast"
    )
    return _Recorder(kernel, run_id)


def _status(kernel: Kernel, recorder: _Recorder) -> tuple[RunStatus, str | None, int]:
    run = run_store.get_run(kernel, recorder.run_id)
    return run.status, run.error, run.input_tokens


async def _events(*, then: BaseException | None = None) -> AsyncIterator[Any]:
    yield "first event"
    if then is not None:
        raise then
    yield "second event"


def test_a_model_that_raises_ends_the_run_as_failed_with_plain_words(kernel: Kernel) -> None:
    recorder = _new_run(kernel)

    async def go() -> None:
        async for _ in recorder.watch(_events(then=ModelHTTPError(429, "m", {"x": 1}))):
            pass

    with pytest.raises(AppError):
        asyncio.run(go())
    status, error, _ = _status(kernel, recorder)
    assert (
        status is RunStatus.FAILED
        and error == "The provider says you are over your rate limit or quota."
    )


def test_a_browser_that_leaves_mid_stream_ends_the_run_as_stopped_with_the_usage_so_far(
    kernel: Kernel,
) -> None:
    recorder = _new_run(kernel)
    recorder.usage.input_tokens, recorder.usage.output_tokens = 120, 30

    async def go() -> None:
        stream = recorder.watch(_events())
        assert await anext(stream) == "first event"
        await stream.aclose()  # what the server does when the client disconnects

    asyncio.run(go())
    assert _status(kernel, recorder) == (RunStatus.STOPPED, None, 120)


def test_a_save_that_fails_ends_the_run_as_failed_with_an_error(kernel: Kernel) -> None:
    recorder = _new_run(kernel)

    def save() -> None:
        raise OSError("disk full")

    async def go() -> None:
        stream = recorder.watch(_events())
        await anext(stream)
        with pytest.raises(OSError, match="disk full"):
            await recorder.complete(save, recorder.usage)
        await stream.aclose()  # the failed save closes the stream, which must not say "stopped"

    asyncio.run(go())
    status, error, _ = _status(kernel, recorder)
    assert status is RunStatus.FAILED and error


def test_a_disconnect_right_after_the_save_leaves_the_run_succeeded(kernel: Kernel) -> None:
    recorder = _new_run(kernel)
    saved: list[str] = []
    usage = recorder.usage.__class__(input_tokens=50, output_tokens=9)

    async def go() -> None:
        stream = recorder.watch(_events())
        await anext(stream)
        await recorder.complete(lambda: saved.append("answer"), usage)
        await stream.aclose()  # the browser leaves just after the answer was saved

    asyncio.run(go())
    assert saved == ["answer"]
    assert _status(kernel, recorder) == (RunStatus.SUCCEEDED, None, 50)


def test_a_disconnect_during_the_save_does_not_cut_it_short(kernel: Kernel) -> None:
    recorder = _new_run(kernel)
    release = threading.Event()
    saved: list[str] = []

    def save() -> None:
        release.wait(120)  # the save is still running when the request unwinds
        saved.append("answer")

    async def go() -> None:
        stream = recorder.watch(_events())
        await anext(stream)

        async def let_the_save_end_late() -> None:
            # Only after the browser has left and the request has had every chance to unwind.
            await asyncio.sleep(0.3)
            release.set()

        late = asyncio.create_task(let_the_save_end_late())
        with anyio.CancelScope() as browser:

            async def leave() -> None:
                await asyncio.sleep(0.05)
                browser.cancel()  # the browser's disconnect cancels the request's tasks

            async with anyio.create_task_group() as group:
                group.start_soon(leave)
                await recorder.complete(save, recorder.usage)
        # The request is unwinding now. Without the shield that happened at 0.05 s, the stream
        # closes as "stopped" while the save is still blocked, and the later success is ignored.
        await stream.aclose()
        await late
        await asyncio.sleep(0.3)  # let the worker thread finish

    asyncio.run(go())
    assert saved == ["answer"]  # the answer was saved whole, and the run says so
    assert _status(kernel, recorder)[0] is RunStatus.SUCCEEDED


def test_a_failed_save_over_http_ends_the_run_failed_not_stopped(
    chat: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = store.add_message

    def add_message(*args: Any, **kwargs: Any) -> Any:
        if kwargs.get("role") == "assistant":
            raise OSError("disk full")
        return real(*args, **kwargs)

    monkeypatch.setattr(store, "add_message", add_message)
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("hi"))
    run = action(chat, "runs.list")["runs"][0]
    assert run["status"] == "failed" and run["error"]


def test_a_stopped_run_keeps_the_tokens_of_the_answers_that_finished(
    registry: ActionRegistry,
) -> None:
    release = threading.Event()

    async def stream(messages: list[ModelMessage], _i: AgentInfo) -> AsyncIterator[Any]:
        if len(messages) == 1:  # first request: a tool call, which completes a model answer
            yield {0: DeltaToolCall(name="search_query", json_args='{"q": "nothing"}')}
            return
        yield "Half of an "
        await asyncio.to_thread(release.wait, 120)  # the browser stops before this ends
        yield "answer."

    def never_batch(_m: list[ModelMessage], _i: AgentInfo) -> Any:
        raise AssertionError("a streamed run must not use the batch path")

    model = FunctionModel(never_batch, stream_function=stream)
    server = LiveServer(registry, model_resolver=lambda _name: model)
    server.start()
    try:
        thread = httpx.post(
            f"{server.base}/api/actions/chat.threads.create", json={"agent_id": "librarian"},
            headers=server.headers, timeout=30,
        ).json()["id"]  # fmt: skip
        with httpx.stream(
            "POST", f"{server.base}/api/chat/{thread}/stream", json=body_for("hi"),
            headers=server.headers, timeout=60,
        ) as res:  # fmt: skip
            for line in res.iter_lines():
                if line.startswith("data: ") and "text-delta" in line:
                    break
        deadline = time.monotonic() + 60
        runs: list[dict[str, Any]] = []
        while time.monotonic() < deadline:
            runs = httpx.post(
                f"{server.base}/api/actions/runs.list", json={}, headers=server.headers, timeout=30
            ).json()["runs"]
            if runs and runs[0]["status"] != "running":
                break
            time.sleep(0.1)
        assert runs[0]["status"] == "stopped"
        assert runs[0]["input_tokens"] > 0  # the finished tool-call answer still counts
    finally:
        release.set()
        server.stop()


# --- parallel calls of one tool finish in any order ------------------------------------------


def test_results_of_parallel_calls_finish_in_reverse_and_keep_their_call_ids(
    chat: TestClient, kernel: Kernel
) -> None:
    recorder = _new_run(kernel)
    first = ToolCallPart("search_query", {"q": "a"}, tool_call_id="call-a")
    second = ToolCallPart("search_query", {"q": "b"}, tool_call_id="call-b")

    async def events() -> AsyncIterator[Any]:
        yield FunctionToolCallEvent(first)
        yield FunctionToolCallEvent(second)
        # The second call answers first: results arrive in the order the calls finish.
        yield FunctionToolResultEvent(ToolReturnPart("search_query", "result b", "call-b"))
        yield FunctionToolResultEvent(ToolReturnPart("search_query", "result a", "call-a"))

    async def go() -> None:
        async for _ in recorder.watch(events()):
            pass

    asyncio.run(go())
    run = action(chat, "runs.get", {"id": str(recorder.run_id)})
    steps = [(s["kind"], s["call_id"], s["detail"]) for s in run["step_log"]]
    assert steps == [
        ("tool_call", "call-a", "{'q': 'a'}"),
        ("tool_call", "call-b", "{'q': 'b'}"),
        ("tool_result", "call-b", "result b"),
        ("tool_result", "call-a", "result a"),
    ]
