"""The monthly budget: money or tokens, the chat question, waiting work and the allowance."""

import asyncio
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from sqlalchemy import text
from tests import test_chat_runtime
from tests.fake_clock import FakeClock
from tests.lib_helpers import call, draft_then_done, scripted_model, streaming_model
from tests.test_automations import SyncExecutor, auto, make, runs_of
from tests.test_capture_worker_and_cli import FixtureFetcher, _wait
from tests.test_chat_ask import answer_body, detail, said
from tests.test_chat_runtime import Script, action, ask, body_for, frames, new_thread
from tests.test_chat_summary import prompts, runs
from tests.test_usage import PRICE_VERSION, _insert_run, _local, _utc_iso

from studiolo.agents import budget, run_store, specs
from studiolo.agents.distiller import DistillSource, run_distill
from studiolo.agents.headless import run_headless
from studiolo.agents.runtime import compose
from studiolo.contracts.budget import (
    BUDGET_ALLOW_LABEL,
    BUDGET_OPTIONS,
    BUDGET_QUESTION,
    BUDGET_SEND_LABEL,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id
from studiolo.kernel import Kernel
from studiolo.modules.automations.scheduler import AutomationScheduler
from studiolo.modules.capture.actions import WAITING_TOPIC
from studiolo.modules.capture.pipeline import CapturePipeline, CaptureWorker

chat = test_chat_runtime.chat
script = test_chat_runtime.script


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock(datetime(2026, 12, 1, 9, 0))


@pytest.fixture
def sched(kernel: Kernel, clock: FakeClock) -> Iterator[AutomationScheduler]:
    kernel.clock = clock
    scheduler = AutomationScheduler(kernel, pool=SyncExecutor(), tick_seconds=3600)
    scheduler.start()
    yield scheduler
    scheduler.stop()


def _reach_money(chat: TestClient, limit: float = 1.0, cost: float = 2.0) -> Kernel:
    """Put the chat client on a December clock and spend past its money budget."""
    kernel: Kernel = chat.app.state.kernel  # type: ignore[union-attr]
    kernel.clock = FakeClock(datetime(2026, 12, 15, 9, 0))
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 15, 8, 0)), cost_usd=cost)
    action(chat, "settings.budget.set", {"kind": "money", "limit": limit})
    return kernel


def _answer_text(seen: list[str], text: str = "Here it is.") -> FunctionModel:
    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        last = [p for m in messages for p in m.parts if isinstance(p, UserPromptPart)]
        seen.append(str(last[-1].content))
        return ModelResponse(parts=[TextPart(text)])

    return streaming_model(respond)


def _waiting_content(kernel: Kernel, snapshot_id: Any) -> str:
    with kernel.uow(write=False) as uow:
        raw = uow.session.execute(
            text("SELECT content FROM source_snapshots WHERE id = :i"), {"i": str(snapshot_id)}
        ).scalar()
    return "" if raw is None else str(raw)


# --- settings and month totals -----------------------------------------------------------------


def test_budget_settings_default_off_and_actions_report_their_state(
    kernel: Kernel, clock: FakeClock
) -> None:
    kernel.clock = clock
    seen: list[Any] = []
    kernel.bus.subscribe(seen.append)
    off = call(kernel, "settings.budget.get")
    assert off.kind == "money" and off.limit == 0 and off.level == "ok"
    assert off.percent is None and off.used_usd is None and off.allowed is False
    assert off.month == "2026-12" and off.month_end == "2027-01-01T00:00:00+07:00"

    saved = call(kernel, "settings.budget.set", {"kind": "tokens", "limit": 500})
    assert saved.kind == "tokens" and saved.limit == 500 and saved.level == "ok"
    assert saved.percent == 0
    allowed = call(kernel, "settings.budget.allow", {"allowed": True})
    assert allowed.allowed is True
    cleared = call(kernel, "settings.budget.allow", {"allowed": False})
    assert cleared.allowed is False
    assert [e.topic for e in seen] == [budget.BUDGET_EVENT] * 3
    assert seen[0].payload == {"allowed": False, "level": "ok"}
    assert seen[1].payload == {"allowed": True, "level": "ok"}

    with pytest.raises(AppError) as err:
        call(kernel, "settings.budget.set", {"kind": "money", "limit": -1})
    assert err.value.code is ErrorCode.INVALID_INPUT


def test_money_and_token_budgets_warn_at_eighty_and_stop_at_hundred(
    kernel: Kernel, clock: FakeClock
) -> None:
    kernel.clock = clock
    _insert_run(
        kernel,
        started_at=_utc_iso(_local(2026, 12, 10, 8, 0)),
        input_tokens=300,
        output_tokens=500,
        cost_usd=8.0,
    )
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 10.0})
    money = call(kernel, "settings.budget.get")
    assert money.level == "warning" and money.percent == pytest.approx(80.0)
    assert money.used_usd == pytest.approx(8.0)

    tokens = call(kernel, "settings.budget.set", {"kind": "tokens", "limit": 1000})
    assert tokens.level == "warning" and tokens.percent == pytest.approx(80.0)
    assert tokens.used_tokens == 800

    _insert_run(
        kernel,
        started_at=_utc_iso(_local(2026, 12, 11, 8, 0)),
        input_tokens=100,
        output_tokens=150,
        cost_usd=2.0,
    )
    assert call(kernel, "settings.budget.get").level == "reached"
    money = call(kernel, "settings.budget.set", {"kind": "money", "limit": 10.0})
    assert money.level == "reached" and money.percent == pytest.approx(100.0)
    assert money.used_usd == pytest.approx(10.0)


def test_unknown_cost_counts_for_the_token_limit_only(kernel: Kernel, clock: FakeClock) -> None:
    kernel.clock = clock
    _insert_run(
        kernel,
        started_at=_utc_iso(_local(2026, 12, 10, 8, 0)),
        input_tokens=900,
        cost_usd=None,
        price_version=PRICE_VERSION,
        provider="custom",
        model_id="mystery",
    )
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 0.01})
    money = call(kernel, "settings.budget.get")
    assert money.level == "ok" and money.used_usd is None
    assert money.priced_runs == 0 and money.left_out_runs == 1
    assert money.price_unknown_runs == 1 and money.used_tokens == 900
    assert money.note is not None and "unknown cost" in money.note
    assert "token budget" in money.note

    tokens = call(kernel, "settings.budget.set", {"kind": "tokens", "limit": 800})
    assert tokens.level == "reached" and tokens.used_tokens == 900
    assert tokens.used_usd is None and tokens.note is None
    assert tokens.percent == pytest.approx(112.5)

    _insert_run(
        kernel,
        started_at=_utc_iso(_local(2026, 12, 11, 8, 0)),
        input_tokens=100,
        cost_usd=0.5,
    )
    money = call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    assert money.used_usd == pytest.approx(0.5) and money.level == "ok"
    assert money.priced_runs == 1 and money.left_out_runs == 1
    assert call(kernel, "settings.budget.get").used_tokens == 1000


def test_the_allowance_follows_local_time_and_resets_next_month(
    kernel: Kernel, clock: FakeClock
) -> None:
    kernel.clock = FakeClock(datetime(2026, 12, 31, 23, 30))
    _insert_run(
        kernel,
        started_at=_utc_iso(datetime(2026, 12, 31, 16, 0, tzinfo=UTC)),
        cost_usd=8.0,
    )  # 23:00 on Dec 31 in +07:00
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 10.0})
    call(kernel, "settings.budget.allow", {"allowed": True})
    allowed = call(kernel, "settings.budget.get")
    assert allowed.month == "2026-12" and allowed.allowed is True
    assert allowed.level == "warning"

    kernel.clock.advance(minutes=60)  # 00:30 on Jan 1 local
    fresh = call(kernel, "settings.budget.get")
    assert fresh.month == "2027-01" and fresh.allowed is False
    assert fresh.used_usd is None and fresh.level == "ok" and fresh.percent is None

    # 18:00 UTC on Dec 31 is 01:00 on Jan 1 in +07:00, so it belongs to January.
    _insert_run(
        kernel,
        started_at=_utc_iso(datetime(2026, 12, 31, 18, 0, tzinfo=UTC)),
        cost_usd=2.0,
    )
    later = call(kernel, "settings.budget.get")
    assert later.used_usd == pytest.approx(2.0) and later.level == "ok"
    assert later.percent == pytest.approx(20.0)


def test_a_run_crossing_the_budget_before_start_holds_the_chat_send(
    chat: TestClient, script: Script, monkeypatch: pytest.MonkeyPatch
) -> None:
    kernel: Kernel = chat.app.state.kernel  # type: ignore[union-attr]
    kernel.clock = FakeClock(datetime(2026, 12, 15, 9, 0))
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 15, 8, 0)), cost_usd=0.99)
    action(chat, "settings.budget.set", {"kind": "money", "limit": 1.0})
    crossed: list[int] = []
    original = run_store.start_run

    def cross(*args: Any, **kwargs: Any) -> Any:
        if not crossed:
            crossed.append(1)
            _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 15, 8, 30)), cost_usd=0.02)
        return original(*args, **kwargs)

    monkeypatch.setattr(run_store, "start_run", cross)
    calls: list[str] = []
    script.model = _answer_text(calls)
    thread = new_thread(chat)
    res = chat.post(f"/api/chat/{thread}/stream", json=body_for("held at the line"))
    assert res.status_code == 200
    assert crossed == [1] and calls == []
    assert runs(chat, thread) == []
    opened = detail(chat, thread)
    assert opened["messages"] == []
    [asked] = opened["questions"]
    assert asked["kind"] == "budget" and asked["pending_text"] == "held at the line"
    assert asked["answer"] is None


# --- chat: the question at 100% -----------------------------------------------------------------


def test_a_send_at_the_budget_asks_and_holds_the_message(chat: TestClient, script: Script) -> None:
    kernel = _reach_money(chat)
    calls: list[str] = []
    script.model = _answer_text(calls)
    thread = new_thread(chat)
    res = chat.post(f"/api/chat/{thread}/stream", json=body_for("Write a long essay"))
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/event-stream")
    parsed = frames(res.text)
    assert parsed[-1] == "[DONE]" and not any(
        isinstance(f, dict) and f["type"] == "error" for f in parsed
    )
    assert any(
        isinstance(f, dict) and f["type"] == "finish" and f["finishReason"] == "stop"
        for f in parsed
    )
    assert calls == [] and runs(chat, thread) == []

    opened = detail(chat, thread)
    assert opened["messages"] == []
    [asked] = opened["questions"]
    assert asked["kind"] == "budget" and asked["question"] == BUDGET_QUESTION
    assert asked["call_id"] == "" and asked["style"] == "buttons"
    assert asked["options"] == BUDGET_OPTIONS == [BUDGET_SEND_LABEL, BUDGET_ALLOW_LABEL]
    assert asked["pending_text"] == "Write a long essay" and asked["answer"] is None
    assert call(kernel, "settings.budget.get").level == "reached"


def test_a_budget_question_takes_only_one_of_its_buttons(chat: TestClient, script: Script) -> None:
    _reach_money(chat)
    calls: list[str] = []
    script.model = _answer_text(calls)
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("Write a long essay"))
    [asked] = detail(chat, thread)["questions"]
    for bad in (
        {"choices": []},
        {"choices": [BUDGET_SEND_LABEL, BUDGET_ALLOW_LABEL]},
        {"choices": ["Sure"]},
        {"text": "go on"},
        {"you_decide": True},
    ):
        res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], **bad))
        assert res.status_code == 422, (bad, res.text)
    still = detail(chat, thread)
    assert still["questions"][0]["answer"] is None and calls == []
    assert still["messages"] == []


def test_send_this_one_replays_the_message_once(chat: TestClient, script: Script) -> None:
    kernel = _reach_money(chat)
    calls: list[str] = []
    script.model = _answer_text(calls)
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    [asked] = detail(chat, thread)["questions"]

    res = chat.post(
        f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[BUDGET_SEND_LABEL])
    )
    assert res.status_code == 200 and "Here it is." in said(res)
    assert calls == ["hello"] and len(calls) == 1
    opened = detail(chat, thread)
    assert [m["role"] for m in opened["messages"]] == ["user", "assistant"]
    assert opened["messages"][0]["text"] == "hello"
    assert opened["messages"][1]["text"] == "Here it is."
    assert opened["questions"][0]["answer"]["choices"] == [BUDGET_SEND_LABEL]
    assert opened["questions"][0]["answered_at"] is not None
    state = call(kernel, "settings.budget.get")
    assert state.level == "reached" and state.allowed is False

    again = chat.post(f"/api/chat/{thread}/stream", json=body_for("one more"))
    assert again.status_code == 200 and len(calls) == 1
    opened = detail(chat, thread)
    assert len(opened["questions"]) == 2
    assert opened["questions"][1]["pending_text"] == "one more"
    assert opened["questions"][1]["answer"] is None
    assert len(opened["messages"]) == 2


def test_allow_until_the_end_of_the_month_lets_the_send_and_the_month_through(
    chat: TestClient, script: Script
) -> None:
    kernel = _reach_money(chat)
    calls: list[str] = []
    script.model = _answer_text(calls, "Allowed answer.")
    events: list[Any] = []
    kernel.bus.subscribe(events.append)
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    [asked] = detail(chat, thread)["questions"]

    res = chat.post(
        f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[BUDGET_ALLOW_LABEL])
    )
    assert res.status_code == 200 and "Allowed answer." in said(res)
    assert calls == ["hello"]
    opened = detail(chat, thread)
    assert opened["questions"][0]["answer"]["choices"] == [BUDGET_ALLOW_LABEL]
    assert [m["text"] for m in opened["messages"]] == ["hello", "Allowed answer."]
    state = call(kernel, "settings.budget.get")
    assert state.allowed is True and state.level == "reached"
    assert any(
        e.topic == budget.BUDGET_EVENT and e.payload == {"allowed": True, "level": "reached"}
        for e in events
    )

    following = chat.post(f"/api/chat/{thread}/stream", json=body_for("next message"))
    assert following.status_code == 200 and "Allowed answer." in said(following)
    assert calls == ["hello", "next message"]
    assert len(detail(chat, thread)["questions"]) == 1


@pytest.mark.parametrize("choice", [BUDGET_SEND_LABEL, BUDGET_ALLOW_LABEL])
def test_a_failed_budget_answer_leaves_the_question_open_and_replays_once(
    chat: TestClient, script: Script, choice: str
) -> None:
    kernel = _reach_money(chat)
    calls: list[str] = []
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    [asked] = detail(chat, thread)["questions"]

    def broken(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        raise RuntimeError("the provider fell over")

    script.model = streaming_model(broken)
    chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[choice]))
    opened = detail(chat, thread)
    assert opened["questions"][0]["answer"] is None and opened["messages"] == []
    state = call(kernel, "settings.budget.get")
    assert state.allowed is False

    script.model = _answer_text(calls, "Here it is.")
    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[choice]))
    assert res.status_code == 200 and "Here it is." in said(res)
    assert calls == ["hello"]
    opened = detail(chat, thread)
    assert [m["role"] for m in opened["messages"]] == ["user", "assistant"]
    assert [m["text"] for m in opened["messages"]] == ["hello", "Here it is."]
    assert opened["questions"][0]["answer"]["choices"] == [choice]
    assert opened["questions"][0]["answered_at"] is not None
    state = call(kernel, "settings.budget.get")
    assert state.allowed is (choice == BUDGET_ALLOW_LABEL)


def test_a_budget_question_answered_after_the_month_rolls_over_does_not_allow_the_new_month(
    chat: TestClient, script: Script
) -> None:
    kernel = _reach_money(chat)
    kernel.clock = FakeClock(datetime(2026, 12, 31, 23, 59))
    calls: list[str] = []
    script.model = _answer_text(calls, "Done.")
    thread = new_thread(chat)
    chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    [asked] = detail(chat, thread)["questions"]
    assert asked["kind"] == "budget"
    kernel.clock = FakeClock(datetime(2027, 1, 1, 0, 1))

    res = chat.post(
        f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[BUDGET_ALLOW_LABEL])
    )
    assert res.status_code == 200 and "Done." in said(res)
    state = call(kernel, "settings.budget.get")
    assert state.month == "2027-01" and state.allowed is False and state.level == "ok"
    assert calls == ["hello"]
    opened = detail(chat, thread)
    assert [m["role"] for m in opened["messages"]] == ["user", "assistant"]
    assert [m["text"] for m in opened["messages"]] == ["hello", "Done."]
    assert opened["questions"][0]["answer"]["choices"] == [BUDGET_ALLOW_LABEL]


def test_a_streaming_answer_finishes_and_then_the_next_send_asks(
    chat: TestClient, script: Script
) -> None:
    action(chat, "settings.budget.set", {"kind": "tokens", "limit": 1})
    calls: list[str] = []
    script.model = _answer_text(calls, "A complete answer.")

    thread = new_thread(chat)
    res = chat.post(f"/api/chat/{thread}/stream", json=body_for("hello"))
    assert res.status_code == 200 and "A complete answer." in said(res)
    assert frames(res.text)[-1] == "[DONE]" and calls == ["hello"]
    opened = detail(chat, thread)
    assert [m["text"] for m in opened["messages"]] == ["hello", "A complete answer."]
    state = action(chat, "settings.budget.get")
    assert state["level"] == "reached" and state["used_tokens"] >= 1

    following = chat.post(f"/api/chat/{thread}/stream", json=body_for("another"))
    assert following.status_code == 200 and len(calls) == 1
    questions = detail(chat, thread)["questions"]
    assert [q["kind"] for q in questions] == ["budget"]
    assert questions[0]["pending_text"] == "another"


def test_the_compaction_summary_still_runs_and_counts_at_the_budget(
    chat: TestClient, script: Script
) -> None:
    action(chat, "settings.budget.set", {"kind": "tokens", "limit": 10})
    seen: list[str] = []

    async def stream(messages: list[ModelMessage], _info: AgentInfo) -> AsyncIterator[str]:
        seen.append(prompts(messages))
        yield "long answer " * 2950

    def summarize(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        assert not info.function_tools and "initial turn" in prompts(messages)
        return ModelResponse(parts=[TextPart("Remember the initial turn.")])

    script.model = FunctionModel(summarize, stream_function=stream)
    thread = new_thread(chat)
    first = ask(chat, thread, "initial turn")
    assert not any(isinstance(f, dict) and f["type"] == "error" for f in first)
    rows = {row[0]: row for row in runs(chat, thread)}
    assert rows["chat"][1] == "succeeded" and rows["chat.summary"][1] == "succeeded"
    chat_tokens = rows["chat"][2] + rows["chat"][3]
    summary_tokens = rows["chat.summary"][2] + rows["chat.summary"][3]
    assert summary_tokens > 0

    state = action(chat, "settings.budget.get")
    assert state["level"] == "reached"
    assert state["used_tokens"] == chat_tokens + summary_tokens
    assert state["used_tokens"] > chat_tokens
    assert len(seen) == 1


# --- automations --------------------------------------------------------------------------------


def _due_with_budget(kernel: Kernel, clock: FakeClock, sched: AutomationScheduler) -> Any:
    calls: list[int] = []

    def respond(_messages: list[ModelMessage], _n: int) -> ModelResponse:
        calls.append(1)
        return ModelResponse(parts=[TextPart("Digest written.")])

    kernel.model_resolver = lambda _name: scripted_model(respond)
    _insert_run(
        kernel,
        started_at=_utc_iso(_local(2026, 12, 1, 8, 0)),
        cost_usd=2.0,
    )
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    saved = make(kernel)
    clock.advance(days=5, hours=11)  # Sunday 20:00, the cron slot
    queued = sched.tick()
    assert len(queued) == 1
    rows = runs_of(kernel, saved.id)
    assert len(rows) == 1 and rows[0].status == "queued"
    assert rows[0].waiting_for_budget is True and rows[0].run_id is None
    assert calls == []
    assert sched.tick() == [] and calls == []
    return saved, calls


def test_an_automation_waits_for_the_budget_and_catches_up_when_allowed(
    kernel: Kernel, clock: FakeClock, sched: AutomationScheduler
) -> None:
    saved, calls = _due_with_budget(kernel, clock, sched)
    call(kernel, "settings.budget.allow", {"allowed": True})
    rows = runs_of(kernel, saved.id)
    assert len(rows) == 1 and rows[0].status == "succeeded"
    assert rows[0].waiting_for_budget is False and rows[0].run_id is not None
    assert calls == [1]
    assert auto(kernel, saved.id).last_status == "succeeded"
    assert call(kernel, "settings.budget.get").allowed is True


def test_an_automation_waits_for_the_budget_and_catches_up_next_month(
    kernel: Kernel, clock: FakeClock, sched: AutomationScheduler
) -> None:
    saved, calls = _due_with_budget(kernel, clock, sched)
    clock.advance(days=26)  # Jan 1 20:00 local
    queued = sched.tick()
    assert len(queued) == 1
    rows = runs_of(kernel, saved.id)
    assert len(rows) == 1 and rows[0].status == "succeeded"
    assert rows[0].waiting_for_budget is False
    assert calls == [1]
    state = call(kernel, "settings.budget.get")
    assert state.month == "2027-01" and state.allowed is False and state.level == "ok"


# --- captures -----------------------------------------------------------------------------------


def test_a_capture_saves_the_raw_page_and_waits_for_budget(
    kernel: Kernel, clock: FakeClock
) -> None:
    kernel.clock = clock
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 1, 8, 0)), cost_usd=2.0)
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    factory_calls: list[int] = []

    def factory() -> FunctionModel:
        factory_calls.append(1)
        return draft_then_done()

    pipeline = CapturePipeline(kernel, FixtureFetcher(), factory)
    events: list[Any] = []
    kernel.bus.subscribe(events.append)
    queued = call(kernel, "capture.submit", {"url": "http://site.test/a"})
    status = pipeline.process(queued.snapshot_id)
    assert status.status == "waiting_for_budget"
    assert status.draft_ids == [] and status.failed_step is None and status.error is None
    assert status.untrusted is True and status.title is not None
    assert factory_calls == [] and call(kernel, "library.review.list").items == []
    assert call(kernel, "capture.list").captures == []
    assert any(
        e.topic == WAITING_TOPIC and e.payload["snapshot_id"] == str(queued.snapshot_id)
        for e in events
    )
    with kernel.uow(write=False) as uow:
        row = tuple(
            uow.session.execute(
                text("SELECT status, content FROM source_snapshots WHERE id = :i"),
                {"i": str(queued.snapshot_id)},
            ).one()
        )
    assert row[0] == "fetched"
    assert row[1] is not None and "Sài Gòn" in str(row[1])
    assert "Sài Gòn" in _waiting_content(kernel, queued.snapshot_id)

    worker = CaptureWorker(kernel, pipeline)
    worker.start()
    try:
        assert call(kernel, "capture.get", {"snapshot_id": str(queued.snapshot_id)}).status == (
            "waiting_for_budget"
        )
        call(kernel, "settings.budget.allow", {"allowed": True})
        done = _wait(
            lambda: (
                (
                    s := call(kernel, "capture.get", {"snapshot_id": str(queued.snapshot_id)})
                ).draft_ids
                and s
            )
        )
        assert done.status == "fetched" and len(done.draft_ids) == 1
        assert factory_calls == [1]
        inbox = call(kernel, "library.review.list").items
        assert [str(i.id) for i in inbox] == [str(done.draft_ids[0])] and inbox[0].tainted
        assert "Sài Gòn" in _waiting_content(kernel, queued.snapshot_id)
        with kernel.uow(write=False) as uow:
            flag = uow.session.execute(
                text("SELECT waiting_for_budget FROM source_snapshots WHERE id = :i"),
                {"i": str(queued.snapshot_id)},
            ).scalar()
        assert flag == 0
    finally:
        worker.stop()


def test_a_waiting_capture_catches_up_next_month(kernel: Kernel, clock: FakeClock) -> None:
    kernel.clock = clock
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 1, 8, 0)), cost_usd=2.0)
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    factory_calls: list[int] = []

    def factory() -> FunctionModel:
        factory_calls.append(1)
        return draft_then_done()

    pipeline = CapturePipeline(kernel, FixtureFetcher(), factory)
    queued = call(kernel, "capture.submit", {"url": "http://site.test/b"})
    assert pipeline.process(queued.snapshot_id).status == "waiting_for_budget"
    assert factory_calls == []

    scheduler = AutomationScheduler(kernel, pool=SyncExecutor(), tick_seconds=3600)
    scheduler.start()  # sees the budget reached in December
    worker = CaptureWorker(kernel, pipeline)
    worker.start()
    try:
        clock.advance(days=32)  # Jan 2 local
        scheduler.tick()  # crossing into the new month announces the budget changed
        done = _wait(
            lambda: (
                (
                    s := call(kernel, "capture.get", {"snapshot_id": str(queued.snapshot_id)})
                ).draft_ids
                and s
            )
        )
        assert done.status == "fetched" and len(done.draft_ids) == 1
        assert factory_calls == [1]
        assert "Sài Gòn" in _waiting_content(kernel, queued.snapshot_id)
    finally:
        worker.stop()
        scheduler.stop()


def _cross_budget_before_start(
    kernel: Kernel, clock: FakeClock, monkeypatch: pytest.MonkeyPatch
) -> list[int]:
    kernel.clock = clock
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 1, 8, 0)), cost_usd=0.99)
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    crossed: list[int] = []
    original = run_store.start_run

    def cross(*args: Any, **kwargs: Any) -> Any:
        if not crossed:
            crossed.append(1)
            _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 1, 8, 30)), cost_usd=0.02)
        return original(*args, **kwargs)

    monkeypatch.setattr(run_store, "start_run", cross)
    return crossed


def test_a_headless_run_crossing_the_budget_before_start_is_refused(
    kernel: Kernel, clock: FakeClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    crossed = _cross_budget_before_start(kernel, clock, monkeypatch)
    calls: list[int] = []

    def respond(_messages: list[ModelMessage], _n: int) -> ModelResponse:
        calls.append(1)
        return ModelResponse(parts=[TextPart("Done.")])

    model = scripted_model(respond)
    found = specs.find(kernel.home, "studiolo")
    assert found.spec is not None
    composed = compose(kernel, found.spec)
    with pytest.raises(AppError) as err:
        asyncio.run(
            run_headless(
                kernel,
                found.spec,
                composed,
                model,
                "Do the check",
                subject=str(new_id()),
                tainted=False,
            )
        )
    assert err.value.code is ErrorCode.BUDGET_REACHED
    assert crossed == [1] and calls == [] and len(call(kernel, "runs.list").runs) == 2


def test_a_distill_run_crossing_the_budget_before_start_is_refused(
    kernel: Kernel, clock: FakeClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    crossed = _cross_budget_before_start(kernel, clock, monkeypatch)
    model = scripted_model(lambda _messages, _n: ModelResponse(parts=[TextPart("Done.")]))
    source = DistillSource(new_id(), "http://site.test/x", "Title", "Some page text.")
    with pytest.raises(AppError) as err:
        run_distill(kernel, source, model, "fast")
    assert err.value.code is ErrorCode.BUDGET_REACHED
    assert crossed == [1] and len(call(kernel, "runs.list").runs) == 2


def test_unattended_runs_refuse_to_start_at_the_budget(kernel: Kernel, clock: FakeClock) -> None:
    kernel.clock = clock
    _insert_run(kernel, started_at=_utc_iso(_local(2026, 12, 1, 8, 0)), cost_usd=2.0)
    call(kernel, "settings.budget.set", {"kind": "money", "limit": 1.0})
    calls: list[int] = []

    def respond(_messages: list[ModelMessage], _n: int) -> ModelResponse:
        calls.append(1)
        return ModelResponse(parts=[TextPart("Done.")])

    model = scripted_model(respond)
    found = specs.find(kernel.home, "studiolo")
    assert found.spec is not None
    composed = compose(kernel, found.spec)
    with pytest.raises(AppError) as headless:
        asyncio.run(
            run_headless(
                kernel,
                found.spec,
                composed,
                model,
                "Do the check",
                subject=str(new_id()),
                tainted=False,
            )
        )
    assert headless.value.code is ErrorCode.BUDGET_REACHED
    source = DistillSource(new_id(), "http://site.test/x", "Title", "Some page text.")
    with pytest.raises(AppError) as distill:
        run_distill(kernel, source, model, "fast")
    assert distill.value.code is ErrorCode.BUDGET_REACHED
    assert calls == [] and len(call(kernel, "runs.list").runs) == 1
