"""The run log of a chat: whole tool results for the owner, and a stopped answer."""

import asyncio
import json
import threading
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx
import tests.test_chat_runtime as chat_tests
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage
from pydantic_ai.models.function import AgentInfo, FunctionModel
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
from studiolo.kernel import ActionRegistry, Kernel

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
        await asyncio.to_thread(release.wait, 20)  # the browser stops before this ends
        yield "answer."

    def never_batch(_m: list[ModelMessage], _i: AgentInfo) -> Any:
        raise AssertionError("a streamed run must not use the batch path")

    model = FunctionModel(never_batch, stream_function=stream)
    server = LiveServer(registry, model_resolver=lambda _name: model)
    server.start()
    try:
        thread = httpx.post(
            f"{server.base}/api/actions/chat.threads.create", json={"agent_id": "librarian"},
            headers=server.headers, timeout=10,
        ).json()["id"]  # fmt: skip

        def get(name: str, body: dict[str, Any]) -> dict[str, Any]:
            res = httpx.post(
                f"{server.base}/api/actions/{name}", json=body, headers=server.headers, timeout=10
            )
            assert res.status_code == 200, res.text
            return res.json()

        with httpx.stream(
            "POST", f"{server.base}/api/chat/{thread}/stream", json=body_for("hi"),
            headers=server.headers, timeout=30,
        ) as res:  # fmt: skip
            for line in res.iter_lines():
                if line.startswith("data: ") and "text-delta" in line:
                    break  # the AI SDK's stop() closes the fetch here
        deadline = time.monotonic() + 15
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
            headers=server.headers, timeout=30,
        )  # fmt: skip
        assert again.status_code == 200 and "answer." in again.text
    finally:
        release.set()
        server.stop()
