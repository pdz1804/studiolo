"""Review fixes for the agent runtime and chat: ids, citations, the Distiller switch, errors."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from keyring.errors import KeyringError
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.models.function import AgentInfo
from pydantic_ai.models.openai import OpenAIChatModel
from tests.lib_helpers import call, draft_then_done
from tests.test_capture_failures import PUBLIC_IP, _page, _site, _submit
from tests.test_chat_runtime import (
    Script,
    action,
    ask,
    body_for,
    frames,
    new_thread,
    one_row,
    tool_then_text,
)

from studiolo.agents import profiles, run_store, specs
from studiolo.agents.tools import RunDeps, build_tools
from studiolo.contracts.agents import AgentSpec
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import ActionRegistry, Kernel
from studiolo.modules.capture.pipeline import CapturePipeline
from studiolo.modules.chat import store

# fixtures from the runtime test module (same scripted-model setup)
from tests.test_chat_runtime import chat, script  # noqa: F401  # isort: skip


# --- agent ids are never paths ----------------------------------------------------------------


def test_restore_refuses_a_path_and_moves_nothing(chat: TestClient, kernel: Kernel) -> None:  # noqa: F811
    outside = kernel.home.vault_dir / "x.yaml"
    outside.write_text("id: x\nname: X\ninstructions: i\n", encoding="utf-8")
    for bad in ("../../x", "../x", "a/b", "X", ".hidden"):
        for name in ("agents.restore", "agents.delete", "agents.duplicate", "agents.set_enabled"):
            payload: dict[str, Any] = {"id": bad, "enabled": True}
            assert chat.post(f"/api/actions/{name}", json=payload).status_code == 422, (name, bad)
    assert outside.is_file()
    assert not (specs.yours_dir(kernel.home) / "x.yaml").exists()


def test_specs_move_functions_assert_the_folder_themselves(kernel: Kernel) -> None:
    outside = kernel.home.vault_dir / "x.yaml"
    outside.write_text("id: x\nname: X\ninstructions: i\n", encoding="utf-8")
    with pytest.raises(AppError) as err:
        specs.restore_from_trash(kernel.home, "../../x")
    assert err.value.code is ErrorCode.INVALID_INPUT
    with pytest.raises(AppError) as err2:
        specs.move_to_trash(kernel.home, "../x")
    assert err2.value.code is ErrorCode.INVALID_INPUT
    assert outside.is_file()


# --- agents.save validates its input and never 500s -------------------------------------------


def test_save_validates_and_never_500s(chat: TestClient) -> None:  # noqa: F811
    good = {"name": "Ok", "instructions": "Be kind."}
    bad_bodies: list[dict[str, Any]] = [
        {**good, "name": "   "},
        {**good, "instructions": " \n "},
        {**good, "profile": "Not A Profile!"},
        {**good, "profile": "ghost"},
        {**good, "skills": [f"s{n}" for n in range(65)]},
        {**good, "skills": ["  "]},
        {**good, "id": "../x"},
        {**good, "allowed_actions": ["not an action"] * 2},
    ]
    for body in bad_bodies:
        res = chat.post("/api/actions/agents.save", json=body)
        assert res.status_code in (404, 422), (body, res.status_code, res.text)
    saved = action(chat, "agents.save", {"name": "  Padded  ", "instructions": "  hi  "})
    assert saved["spec"]["name"] == "Padded" and saved["spec"]["instructions"] == "hi"
    assert saved["spec"]["profile"] == "fast"
    # A profile the owner saved in Settings is a known name.
    action(chat, "profiles.save", {"name": "mine", "provider": "ollama", "model": "llama"})
    again = action(chat, "agents.save", {**good, "profile": "mine"})
    assert again["spec"]["profile"] == "mine"


# --- citations stay continuous across turns ---------------------------------------------------


def test_citation_numbers_continue_across_turns(
    chat: TestClient,  # noqa: F811
    kernel: Kernel,
    script: Script,  # noqa: F811
) -> None:
    first = call(kernel, "library.notes.create", {"title": "Zebras", "body": "zebra stripes"})
    second = call(kernel, "library.notes.create", {"title": "Quokkas", "body": "quokka smiles"})
    thread = new_thread(chat)
    script.model = tool_then_text([("search_query", {"q": "zebra"})], "Stripes [1].")
    ask(chat, thread, "zebras?")
    script.model = tool_then_text([("search_query", {"q": "quokka"})], "Smiles [2].")
    ask(chat, thread, "quokkas?")
    answers = action(chat, "chat.threads.get", {"id": thread})["messages"]
    assistant = [m for m in answers if m["role"] == "assistant"]
    assert assistant[0]["sources"] == [{"n": 1, "note_id": str(first.id), "title": "Zebras"}]
    # Before the fix the second turn would have numbered the quokka note 1 again.
    assert assistant[1]["sources"] == [{"n": 2, "note_id": str(second.id), "title": "Quokkas"}]
    # A follow-up that cites the first note again keeps its number.
    script.model = tool_then_text([("search_query", {"q": "zebra"})], "Still stripes [1].")
    ask(chat, thread, "zebras again?")
    last = action(chat, "chat.threads.get", {"id": thread})["messages"][-1]
    assert [s["n"] for s in last["sources"]] == [1]


def test_sources_list_only_the_notes_the_answer_cites(
    chat: TestClient,  # noqa: F811
    kernel: Kernel,
    script: Script,  # noqa: F811
) -> None:
    call(kernel, "library.notes.create", {"title": "Zebras", "body": "zebra stripes"})
    thread = new_thread(chat)
    script.model = tool_then_text([("search_query", {"q": "zebra"})], "Nothing cited here.")
    ask(chat, thread, "zebras?")
    answer = action(chat, "chat.threads.get", {"id": thread})["messages"][-1]
    assert answer["sources"] == []


# --- plain errors, one stream per thread, a failed save ---------------------------------------


def test_a_failing_model_shows_a_plain_sentence_not_the_raw_error(
    chat: TestClient,  # noqa: F811
    script: Script,  # noqa: F811
    caplog: pytest.LogCaptureFixture,
) -> None:
    from tests.lib_helpers import streaming_model

    def boom(_m: list[ModelMessage], _i: AgentInfo) -> ModelResponse:
        raise RuntimeError("provider exploded at 10.1.2.3")

    script.model = streaming_model(boom)
    thread = new_thread(chat)
    with caplog.at_level(logging.ERROR):
        res = chat.post(f"/api/chat/{thread}/stream", json=body_for("hi"))
    assert "10.1.2.3" not in res.text and "exploded" not in res.text
    errors = [f for f in frames(res.text) if isinstance(f, dict) and f.get("type") == "error"]
    assert errors and "The model call failed" in errors[0]["errorText"]
    run = action(chat, "runs.list")["runs"][0]
    assert run["status"] == "failed" and "exploded" not in run["error"]
    assert "provider exploded" in caplog.text  # the raw detail is only in the log


def test_a_second_stream_on_a_busy_thread_is_refused(
    chat: TestClient,  # noqa: F811
    kernel: Kernel,
    script: Script,  # noqa: F811
) -> None:
    thread = new_thread(chat)
    live = run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject=thread, model_profile="fast"
    )
    res = chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    assert res.status_code == 409 and "already answering" in res.json()["detail"]
    other = new_thread(chat)  # another thread is not blocked
    assert ask(chat, other, "hello")[-1] == "[DONE]"
    run_store.finish_run(kernel, live, RunStatus.SUCCEEDED)
    assert ask(chat, thread, "hello")[-1] == "[DONE]"


def test_a_run_left_running_by_a_crash_does_not_block_the_thread(
    chat: TestClient,  # noqa: F811
    kernel: Kernel,
) -> None:
    thread = new_thread(chat)
    live = run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject=thread, model_profile="fast"
    )
    long_ago = (datetime.now(UTC) - run_store.STALE_AFTER - timedelta(minutes=1)).isoformat()
    with kernel.uow() as uow:
        from sqlalchemy import text

        uow.session.execute(
            text("UPDATE runs SET started_at = :s WHERE id = :i"), {"s": long_ago, "i": str(live)}
        )
    assert ask(chat, thread, "hello")[-1] == "[DONE]"


def test_a_failed_message_save_finishes_the_run_as_failed(
    chat: TestClient,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    thread = new_thread(chat)

    def broken(*_a: object, **_k: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(store, "add_message", broken)
    with pytest.raises(OSError, match="disk full"):
        chat.post(f"/api/chat/{thread}/stream", json=body_for("hi"))
    run = action(chat, "runs.list")["runs"][0]
    assert run["status"] == "failed" and run["finished_at"] is not None


def test_the_run_log_caps_a_huge_tool_result(kernel: Kernel) -> None:
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject="s", model_profile="fast"
    )
    run_store.record_step(kernel, run_id, "tool_result", "t", "x" * 50_000)
    detail = run_store.get_run(kernel, run_id).step_log[0].detail
    assert detail is not None and len(detail) <= run_store.MAX_DETAIL


# --- a write in the same step as an untrusted read is stored tainted --------------------------


def test_taint_is_read_when_the_call_runs_not_when_it_starts(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    registry: ActionRegistry = kernel.registry
    agent = AgentSpec(id="writer", name="W", instructions="i", allowed_actions=["test.write_note"])
    tools, skipped = build_tools(registry, agent)
    assert not skipped
    deps = RunDeps(
        kernel=kernel,
        spec=agent,
        run_id=run_store.start_run(
            kernel, trigger="chat", agent_id="writer", subject="s", model_profile="fast"
        ),
    )
    real = asyncio.to_thread

    async def read_finishes_while_the_write_waits(fn: Any, *a: Any, **k: Any) -> Any:
        deps.tainted = True  # the same-step read lands before the worker runs the write
        return await real(fn, *a, **k)

    monkeypatch.setattr(asyncio, "to_thread", read_finishes_while_the_write_waits)
    args = {"path": "notes/same-step.md", "title": "t", "body": "b"}
    out = asyncio.run(tools[0].function(SimpleNamespace(deps=deps), **args))  # type: ignore[arg-type]
    assert "waiting_for_approval" in out
    assert one_row(kernel, "SELECT tainted, status FROM approvals") == (1, "pending")


# --- the Distiller switch and the profile store on the capture path ---------------------------


def test_a_switched_off_distiller_skips_the_run_and_retry_resumes(kernel: Kernel) -> None:
    made: list[int] = []

    def factory():  # type: ignore[no-untyped-def]
        made.append(1)
        return draft_then_done()

    call(kernel, "agents.set_enabled", {"id": "distiller", "enabled": False})
    pipeline = CapturePipeline(kernel, _site(_page, [[PUBLIC_IP]]), factory)
    sid = _submit(kernel)
    status = pipeline.process(sid)
    assert (status.status, status.failed_step, status.failure_code) == (
        "failed",
        "distill",
        "distiller_off",
    )
    assert status.error is not None and "turned off" in status.error
    assert made == [] and status.draft_ids == []
    assert one_row(kernel, "SELECT COUNT(*) FROM runs") == (0,)
    assert one_row(kernel, "SELECT content IS NOT NULL FROM source_snapshots") == (1,)  # kept
    call(kernel, "agents.set_enabled", {"id": "distiller", "enabled": True})
    call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    pipeline.resume(sid)
    final = call(kernel, "capture.get", {"snapshot_id": str(sid)})
    assert final.status == "fetched" and len(final.draft_ids) == 1 and made == [1]


def test_the_default_capture_model_follows_the_profile_saved_in_settings(kernel: Kernel) -> None:
    pipeline = CapturePipeline(kernel, _site(_page, [[PUBLIC_IP]]))
    with pytest.raises(AppError) as err:
        pipeline._model_factory()
    assert err.value.code is ErrorCode.MODEL_UNAVAILABLE
    call(kernel, "profiles.save", {"name": "fast", "provider": "ollama", "model": "qwen-saved"})
    model = pipeline._model_factory()
    assert isinstance(model, OpenAIChatModel) and model.model_name == "qwen-saved"


# --- the keychain messages --------------------------------------------------------------------


def test_missing_keychain_is_logged_once_and_errors_name_the_env_fallback(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def refuse(*_a: object, **_k: object) -> None:
        raise KeyringError("no backend")

    monkeypatch.setattr(profiles.keyring, "get_password", refuse)
    monkeypatch.setattr(profiles.keyring, "set_password", refuse)
    monkeypatch.setattr(profiles.keyring, "delete_password", refuse)
    monkeypatch.setattr(profiles, "_warned_no_keychain", False)
    with caplog.at_level(logging.WARNING):
        assert profiles.find_api_key("openai", {}) is None
        assert profiles.find_api_key("openai", {}) is None
    assert caplog.text.count("no OS keychain available") == 1
    for fn in (
        lambda: profiles.store_api_key("openai", "k"),
        lambda: profiles.clear_api_key("openai"),
    ):
        with pytest.raises(AppError) as err:
            fn()
        assert "STUDIOLO_OPENAI_API_KEY" in err.value.message
