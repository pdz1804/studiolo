"""Registry, invoke path, idempotency, approval gate and event bus."""

import pytest
from sqlalchemy import text
from tests.helpers import RUNS, CountOut, Empty, NoteIn

from studiolo.contracts.approvals import ApprovalDecideOutput, ApprovalRequired, ApprovalsListOutput
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionRegistry, CallerContext, Kernel, invoke
from studiolo.kernel.scheduler import StubScheduler
from studiolo.storage.migrate import head_revision
from studiolo.storage.note_index import list_all

UI = CallerContext(surface=Surface.UI)
AGENT = CallerContext(surface=Surface.AGENT, actor="agent:test")


def _notes(kernel: Kernel) -> int:
    with kernel.uow() as uow:
        return len(list_all(uow.session))


def _decide(kernel: Kernel, approval_id: object, decision: str, caller: CallerContext = UI):
    return invoke(
        kernel, "approvals.decide", {"approval_id": str(approval_id), "decision": decision}, caller
    )


def test_registry_is_empty_by_default_and_rejects_duplicates() -> None:
    registry = ActionRegistry()
    assert registry.names() == []
    with pytest.raises(AppError) as err:
        registry.get("nope")
    assert err.value.code is ErrorCode.ACTION_NOT_FOUND

    @registry.action(name="a.b", input=Empty, output=CountOut, permission=Permission.READ)
    def handler(_ctx: object, _: Empty) -> CountOut:  # pragma: no cover - never invoked
        return CountOut(count=1)

    assert registry.for_surface(Surface.UI) == []  # nothing is exposed by default
    with pytest.raises(ValueError, match="already registered"):
        registry.action(name="a.b", input=Empty, output=CountOut, permission=Permission.READ)(
            handler  # type: ignore[arg-type]
        )


def test_system_info_runs_in_process(kernel: Kernel) -> None:
    out = invoke(kernel, "system.info", {}, UI).output
    assert out is not None
    data = out.model_dump()
    assert data["schema_revision"] == head_revision() and data["action_count"] >= 4
    assert isinstance(data["vector_search"], bool) and "sqlite-vec" in data["vector_detail"]


def test_surface_not_exposed_and_unknown_action(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        invoke(kernel, "test.agent_only", {}, UI)
    assert err.value.code is ErrorCode.SURFACE_NOT_EXPOSED
    with pytest.raises(AppError) as err2:
        invoke(kernel, "system.info", {}, AGENT)  # kernel actions are ui+cli only
    assert err2.value.code is ErrorCode.SURFACE_NOT_EXPOSED
    with pytest.raises(AppError) as err3:
        invoke(kernel, "missing.action", {}, UI)
    assert err3.value.code is ErrorCode.ACTION_NOT_FOUND


def test_invalid_input_is_a_typed_error(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        invoke(kernel, "test.write_note", {"path": "a.md"}, UI)
    assert err.value.code is ErrorCode.INVALID_INPUT and "title" in err.value.message


def test_idempotency_key_replays_and_detects_reuse(kernel: Kernel) -> None:
    RUNS.clear()
    caller = CallerContext(surface=Surface.UI, idempotency_key="k1")
    first = invoke(kernel, "test.count", {}, caller)
    again = invoke(kernel, "test.count", {}, caller)
    assert first.output == again.output == CountOut(count=1)
    assert not first.replayed and again.replayed and len(RUNS) == 1
    with pytest.raises(AppError) as err:  # same key, different action
        invoke(kernel, "test.write_note", {"path": "a.md", "title": "t"}, caller)
    assert err.value.code is ErrorCode.IDEMPOTENCY_CONFLICT
    keyed = CallerContext(surface=Surface.UI, idempotency_key="k2")
    invoke(kernel, "test.write_note", {"path": "b.md", "title": "one"}, keyed)
    with pytest.raises(AppError) as err2:  # same key, same action, different input
        invoke(kernel, "test.write_note", {"path": "b.md", "title": "two"}, keyed)
    assert err2.value.code is ErrorCode.IDEMPOTENCY_CONFLICT
    plain = invoke(kernel, "test.count", {}, UI)  # no key: runs again
    assert plain.output == CountOut(count=2)


def test_key_on_non_idempotent_action_is_rejected(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        invoke(kernel, "system.info", {}, CallerContext(surface=Surface.UI, idempotency_key="x"))
    assert err.value.code is ErrorCode.INVALID_INPUT


def test_ui_write_runs_immediately_and_reads_never_wait(kernel: Kernel) -> None:
    result = invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, UI)
    assert result.approval is None and _notes(kernel) == 1
    assert invoke(kernel, "system.info", {}, CallerContext(Surface.CLI, tainted=True)).output


def test_agent_write_waits_then_executes_exactly_once(kernel: Kernel) -> None:
    held = invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, AGENT)
    assert isinstance(held.approval, ApprovalRequired) and held.output is None
    assert _notes(kernel) == 0 and not (kernel.vault.root / "a.md").exists()

    pending = invoke(kernel, "approvals.list", {"status": "pending"}, UI).output
    assert isinstance(pending, ApprovalsListOutput)
    assert [a.id for a in pending.approvals] == [held.approval.approval_id]
    assert pending.approvals[0].actor == "agent:test"

    decided = _decide(kernel, held.approval.approval_id, "approve").output
    assert isinstance(decided, ApprovalDecideOutput) and decided.status.value == "approved"
    assert decided.result is not None and decided.result["path"] == "a.md"
    assert _notes(kernel) == 1 and (kernel.vault.root / "a.md").exists()

    for decision in ("approve", "deny"):
        with pytest.raises(AppError) as err:
            _decide(kernel, held.approval.approval_id, decision)
        assert err.value.code is ErrorCode.APPROVAL_ALREADY_DECIDED
    assert _notes(kernel) == 1


def test_deny_is_recorded_and_nothing_runs(kernel: Kernel) -> None:
    held = invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, AGENT)
    assert held.approval
    out = invoke(
        kernel,
        "approvals.decide",
        {"approval_id": str(held.approval.approval_id), "decision": "deny", "reason": "no"},
        UI,
    ).output
    assert isinstance(out, ApprovalDecideOutput) and out.status.value == "denied"
    record = invoke(kernel, "approvals.list", {"status": "denied"}, UI).output
    assert isinstance(record, ApprovalsListOutput)
    assert record.approvals[0].reason == "no" and record.approvals[0].decided_by == "user"
    assert _notes(kernel) == 0
    with pytest.raises(AppError):
        _decide(kernel, held.approval.approval_id, "approve")


def test_tainted_ui_write_is_pending_too(kernel: Kernel) -> None:
    tainted = CallerContext(surface=Surface.UI, tainted=True)
    held = invoke(kernel, "test.write_note", {"path": "t.md", "title": "T"}, tainted)
    assert held.approval is not None and _notes(kernel) == 0
    approved = _decide(kernel, held.approval.approval_id, "approve").output
    assert approved is not None and _notes(kernel) == 1
    # the stored note carries the taint of the request that created it
    record = invoke(kernel, "approvals.list", {}, UI).output
    assert isinstance(record, ApprovalsListOutput) and record.approvals[0].tainted


def test_tainted_context_cannot_decide(kernel: Kernel) -> None:
    held = invoke(kernel, "test.write_note", {"path": "t.md", "title": "T"}, AGENT)
    assert held.approval
    with pytest.raises(AppError) as err:
        _decide(
            kernel, held.approval.approval_id, "approve", CallerContext(Surface.UI, tainted=True)
        )
    assert err.value.code is ErrorCode.TAINTED_CONTEXT
    with pytest.raises(AppError) as err2:  # agents cannot even reach the action
        _decide(kernel, held.approval.approval_id, "approve", AGENT)
    assert err2.value.code is ErrorCode.SURFACE_NOT_EXPOSED


def test_failed_execution_leaves_approval_pending(kernel: Kernel) -> None:
    ok = invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, UI)
    assert ok.output
    held = invoke(kernel, "test.write_note", {"path": "a.md", "title": "Dup"}, AGENT)
    assert held.approval
    # a.md exists and is indexed, so this write is fine; make it fail by a path conflict instead
    with kernel.uow() as uow:
        uow.session.execute(text("DELETE FROM notes"))  # file exists but is unindexed -> conflict
    with pytest.raises(AppError) as err:
        _decide(kernel, held.approval.approval_id, "approve")
    assert err.value.code is ErrorCode.CONFLICT
    pending = invoke(kernel, "approvals.list", {"status": "pending"}, UI).output
    assert isinstance(pending, ApprovalsListOutput) and len(pending.approvals) == 1


def test_same_key_does_not_queue_twice(kernel: Kernel) -> None:
    caller = CallerContext(surface=Surface.AGENT, actor="agent:test", idempotency_key="same")
    first = invoke(kernel, "test.count", {}, caller)
    second = invoke(kernel, "test.count", {}, caller)
    assert first.approval and second.approval
    assert first.approval.approval_id == second.approval.approval_id


def test_events_are_relayed_once_in_order_to_subscribers(kernel: Kernel) -> None:
    seen: list[int] = []
    unsubscribe = kernel.bus.subscribe(lambda e: seen.append(e.id))
    invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, UI)
    invoke(kernel, "test.write_note", {"path": "b.md", "title": "B"}, UI)
    assert kernel.bus.relay() == []  # nothing left in the outbox
    events = kernel.bus.fetch_after(0)
    assert [e.topic for e in events] == ["note.written", "note.written"]
    assert seen == [e.id for e in events] == sorted(seen)
    assert kernel.bus.fetch_after(events[0].id)[0].id == events[1].id
    unsubscribe()
    invoke(kernel, "test.write_note", {"path": "c.md", "title": "C"}, UI)
    assert len(seen) == 2  # unsubscribed


def test_broken_subscriber_does_not_stop_relay(kernel: Kernel) -> None:
    def boom(_: object) -> None:
        raise RuntimeError("subscriber bug")

    kernel.bus.subscribe(boom)
    invoke(kernel, "test.write_note", {"path": "a.md", "title": "A"}, UI)
    assert len(kernel.bus.fetch_after(0)) == 1


def test_reindex_action_is_dangerous_and_gated_for_agents(kernel: Kernel) -> None:
    spec = kernel.registry.get("vault.reindex")
    assert spec.permission is Permission.DANGEROUS
    assert Surface.AGENT not in spec.surfaces
    report = invoke(kernel, "vault.reindex", {}, CallerContext(surface=Surface.CLI)).output
    assert report is not None


def test_scheduler_is_an_explicit_stub() -> None:
    with pytest.raises(NotImplementedError):
        StubScheduler().schedule("j", "* * * * *", "system.info")
    with pytest.raises(NotImplementedError):
        StubScheduler().cancel("j")


def test_note_in_model_is_used() -> None:
    assert NoteIn(path="a.md", title="t").body == ""
