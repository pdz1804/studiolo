from collections.abc import Iterable
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from tests.lib_helpers import call, dump

from studiolo.contracts.approvals import ApprovalStatus
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke

AGENT = CallerContext(surface=Surface.AGENT, actor="agent:board-keeper")


def make(kernel: Kernel, title: str = "Task", **fields: Any) -> Any:
    return call(kernel, "board.tasks.create", {"title": title, **fields})


def board(kernel: Kernel, **filters: Any) -> list[Any]:
    return call(kernel, "board.tasks.list", filters).tasks


def make_note(kernel: Kernel, title: str = "A note") -> UUID:
    return call(kernel, "library.notes.create", {"title": title, "body": "text"}).id


def error_code(kernel: Kernel, name: str, payload: object, **kwargs: Any) -> ErrorCode:
    with pytest.raises(AppError) as err:
        call(kernel, name, payload, **kwargs)
    return err.value.code


def tie_timestamps(monkeypatch: pytest.MonkeyPatch, module: str, numbers: Iterable[int]) -> None:
    """Stop `module`'s clock and take ids from `numbers`, chosen to sort against insert order."""
    ids = (UUID(int=n) for n in numbers)
    monkeypatch.setattr(f"{module}.utc_now_iso", lambda: "2026-01-01T00:00:00.000Z")
    monkeypatch.setattr(f"{module}.new_id", lambda: next(ids))


# --- create, read, update -------------------------------------------------------------------


def test_create_assigns_refs_defaults_and_end_of_column_order(kernel: Kernel) -> None:
    first = make(kernel, "  First  ", description="# body", due="2026-12-24", owner="Su")
    second = make(kernel, "Second")
    assert (first.ref, second.ref) == ("T-0001", "T-0002")
    assert first.title == "First" and first.column == "inbox" and first.priority == "should"
    assert str(first.due) == "2026-12-24" and first.owner == "Su" and first.version == 1
    assert first.order_key < second.order_key
    assert [t.title for t in board(kernel)] == ["First", "Second"]
    assert first.history[0].kind == "created" and first.history[0].actor == "user"


def test_create_with_checklist_and_notes_and_validation(kernel: Kernel) -> None:
    note = make_note(kernel)
    task = make(kernel, "With extras", checklist=["one", " ", "two"], note_ids=[note, note])
    assert [c.text for c in task.checklist] == ["one", "two"]
    assert [n.id for n in task.notes] == [note]
    assert error_code(kernel, "board.tasks.create", {"title": ""}) is ErrorCode.INVALID_INPUT
    assert error_code(kernel, "board.tasks.create", {"title": "x", "due": "soon"}) is (
        ErrorCode.INVALID_INPUT
    )
    missing = {"title": "x", "note_ids": ["11111111-1111-1111-1111-111111111111"]}
    assert error_code(kernel, "board.tasks.create", missing) is ErrorCode.NOT_FOUND
    assert len(board(kernel)) == 1  # the failed create left nothing behind (rolled back)


def test_refs_are_never_reused_after_a_purge(kernel: Kernel) -> None:
    one = make(kernel, "one")
    call(kernel, "board.tasks.delete", {"id": one.id})
    call(kernel, "board.tasks.purge", {"id": one.id})
    assert make(kernel, "two").ref == "T-0002"


def test_list_filters_and_folded_search(kernel: Kernel) -> None:
    make(kernel, "Đọc bài nghiên cứu", column="todo", priority="must", owner="Phú")
    make(kernel, "Write digest", column="todo", priority="could")
    make(kernel, "Review notes", column="doing", description="ôn tập tiếng Việt")
    assert {t.title for t in board(kernel, column="todo")} == {"Đọc bài nghiên cứu", "Write digest"}
    assert [t.title for t in board(kernel, priority="must")] == ["Đọc bài nghiên cứu"]
    assert [t.title for t in board(kernel, owner="phú")] == ["Đọc bài nghiên cứu"]
    assert [t.title for t in board(kernel, q="doc bai nghien")] == ["Đọc bài nghiên cứu"]
    assert [t.title for t in board(kernel, q="on tap tieng viet")] == ["Review notes"]
    assert [t.title for t in board(kernel, q="T-0002")] == ["Write digest"]
    assert board(kernel, q="nothing like this") == []
    out = call(kernel, "board.tasks.list", {"limit": 1})
    assert len(out.tasks) == 1 and out.total == 3


def test_list_filters_by_due_on_or_before(kernel: Kernel) -> None:
    make(kernel, "Overdue", due="2026-12-01")
    make(kernel, "On the day", due="2026-12-10")
    make(kernel, "Later", due="2026-12-20")
    make(kernel, "Undated")
    assert [t.title for t in board(kernel, due_on_or_before="2026-12-10")] == [
        "Overdue", "On the day",
    ]  # fmt: skip
    assert [t.title for t in board(kernel, due_on_or_before="2026-11-30")] == []
    assert [t.title for t in board(kernel, due_on_or_before="2026-12-31")] == [
        "Overdue", "On the day", "Later",
    ]  # fmt: skip


def test_due_list_can_leave_done_tasks_out_before_the_limit(kernel: Kernel) -> None:
    make(kernel, "Old one", column="done", due="2026-11-01")
    make(kernel, "Old two", column="done", due="2026-11-02")
    make(kernel, "Still open", column="blocked", due="2026-12-10")
    all_due = call(kernel, "board.tasks.list", {"due_on_or_before": "2026-12-31", "limit": 1})
    assert len(all_due.tasks) == 1 and all_due.total == 3
    open_due = call(
        kernel,
        "board.tasks.list",
        {"due_on_or_before": "2026-12-31", "include_done": False, "limit": 1},
    )
    assert [t.title for t in open_due.tasks] == ["Still open"] and open_due.total == 1


def test_board_order_is_column_order_not_alphabetical(kernel: Kernel) -> None:
    for col in ("done", "blocked", "doing", "inbox", "review", "todo"):
        make(kernel, col, column=col)
    assert [t.title for t in board(kernel)] == [
        "inbox", "todo", "doing", "review", "done", "blocked",
    ]  # fmt: skip


def test_update_changes_fields_bumps_version_and_logs_history(kernel: Kernel) -> None:
    task = make(kernel, "Old", due="2026-12-24")
    updated = call(
        kernel, "board.tasks.update",
        {"id": task.id, "expected_version": 1, "title": "New", "priority": "must", "due": None},
    )  # fmt: skip
    assert updated.title == "New" and updated.priority == "must" and updated.due is None
    assert updated.version == 2
    assert updated.history[-1].kind == "updated"
    assert "title changed" in updated.history[-1].detail and "due" in updated.history[-1].detail


def test_update_with_nothing_new_keeps_the_version(kernel: Kernel) -> None:
    task = make(kernel, "Same")
    same = call(
        kernel, "board.tasks.update", {"id": task.id, "expected_version": 1, "title": "Same"}
    )
    assert same.version == 1 and len(same.history) == 1


def test_update_conflict_on_a_stale_version(kernel: Kernel) -> None:
    task = make(kernel, "Race")
    call(kernel, "board.tasks.update", {"id": task.id, "expected_version": 1, "title": "Mine"})
    stale = {"id": task.id, "expected_version": 1, "title": "Theirs"}
    assert error_code(kernel, "board.tasks.update", stale) is ErrorCode.CONFLICT
    assert call(kernel, "board.tasks.get", {"id": task.id}).title == "Mine"


def test_update_can_move_to_another_column(kernel: Kernel) -> None:
    task = make(kernel, "Mover")
    other = make(kernel, "Resident", column="doing")
    moved = call(
        kernel, "board.tasks.update", {"id": task.id, "expected_version": 1, "column": "doing"}
    )
    assert moved.column == "doing" and moved.order_key > other.order_key
    assert "Inbox → Doing" in moved.history[-1].detail


def test_get_unknown_task_is_not_found(kernel: Kernel) -> None:
    missing = {"id": "11111111-1111-1111-1111-111111111111"}
    assert error_code(kernel, "board.tasks.get", missing) is ErrorCode.NOT_FOUND


# --- move -----------------------------------------------------------------------------------


def test_move_between_columns_and_before_a_card(kernel: Kernel) -> None:
    a, b, c = (make(kernel, t, column="todo") for t in "abc")
    moved = call(kernel, "board.tasks.move", {"id": c.id, "column": "todo", "before_id": a.id})
    assert [t.title for t in board(kernel, column="todo")] == ["c", "a", "b"]
    assert moved.version == 1  # moving never conflicts with an open edit
    call(kernel, "board.tasks.move", {"id": a.id, "column": "doing"})
    assert [t.title for t in board(kernel, column="doing")] == ["a"]
    assert call(kernel, "board.tasks.get", {"id": a.id}).history[-1].detail == "To do → Doing"
    call(kernel, "board.tasks.move", {"id": b.id, "column": "doing", "before_id": a.id})
    assert [t.title for t in board(kernel, column="doing")] == ["b", "a"]


def test_move_edge_cases(kernel: Kernel) -> None:
    a = make(kernel, "a", column="todo")
    b = make(kernel, "b", column="todo")
    same = call(kernel, "board.tasks.move", {"id": a.id, "column": "todo", "before_id": a.id})
    assert same.order_key == a.order_key  # dropped onto itself
    no_op = call(kernel, "board.tasks.move", {"id": b.id, "column": "todo"})
    assert no_op.order_key == b.order_key  # already last
    stray = {"id": a.id, "column": "doing", "before_id": b.id}  # b is not in `doing`
    assert error_code(kernel, "board.tasks.move", stray) is ErrorCode.CONFLICT
    assert [t.title for t in board(kernel, column="todo")] == ["a", "b"]


def test_move_to_an_empty_column(kernel: Kernel) -> None:
    task = make(kernel, "solo")
    assert (
        call(kernel, "board.tasks.move", {"id": task.id, "column": "blocked"}).column == "blocked"
    )


# --- duplicate, trash, restore, purge --------------------------------------------------------


def test_duplicate_copies_fields_untick_checklist_and_sits_after_the_original(
    kernel: Kernel,
) -> None:
    note = make_note(kernel)
    first = make(kernel, "Orig", column="todo", checklist=["x"], note_ids=[note], owner="Su")
    make(kernel, "Next", column="todo")
    item = first.checklist[0].id
    call(kernel, "board.checklist.toggle", {"id": first.id, "item_id": item, "done": True})
    call(kernel, "board.comments.add", {"id": first.id, "body": "not copied"})
    copy = call(kernel, "board.tasks.duplicate", {"id": first.id})
    assert copy.title == "Orig (copy)" and copy.owner == "Su" and copy.ref == "T-0003"
    assert [c.done for c in copy.checklist] == [False] and copy.comments == []
    assert [n.id for n in copy.notes] == [note]
    assert [t.title for t in board(kernel, column="todo")] == ["Orig", "Orig (copy)", "Next"]
    assert copy.history[0].detail == "copy of T-0001"


def test_delete_restore_purge_flow_and_cascade(kernel: Kernel) -> None:
    note = make_note(kernel)
    task = make(kernel, "Doomed", checklist=["x"], note_ids=[note])
    call(kernel, "board.comments.add", {"id": task.id, "body": "hi"})
    trashed = call(kernel, "board.tasks.delete", {"id": task.id})
    assert trashed.ref == "T-0001" and board(kernel) == []
    assert call(kernel, "board.tasks.get", {"id": task.id}).deleted_at == trashed.deleted_at
    for name, payload in (
        ("board.tasks.delete", {"id": task.id}),
        ("board.tasks.move", {"id": task.id, "column": "done"}),
        ("board.comments.add", {"id": task.id, "body": "x"}),
    ):
        assert error_code(kernel, name, payload) is ErrorCode.NOT_FOUND
    restored = call(kernel, "board.tasks.restore", {"id": task.id})
    assert restored.deleted_at is None and [t.id for t in board(kernel)] == [task.id]
    assert [h.kind for h in restored.history][-2:] == ["trashed", "restored"]
    assert error_code(kernel, "board.tasks.restore", {"id": task.id}) is ErrorCode.CONFLICT
    assert error_code(kernel, "board.tasks.purge", {"id": task.id}) is ErrorCode.CONFLICT
    call(kernel, "board.tasks.delete", {"id": task.id})
    call(kernel, "board.tasks.purge", {"id": task.id})
    with kernel.uow(write=False) as uow:
        for table in ("tasks", "task_checklist", "task_comments", "task_notes", "task_history"):
            assert uow.session.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar() == 0
        assert uow.session.execute(text("SELECT COUNT(*) FROM notes")).scalar() == 1


def test_restored_task_returns_to_its_old_place(kernel: Kernel) -> None:
    _a, b, c = (make(kernel, t, column="todo") for t in "abc")
    call(kernel, "board.tasks.delete", {"id": b.id})
    call(kernel, "board.tasks.restore", {"id": b.id})
    assert [t.title for t in board(kernel, column="todo")] == ["a", "b", "c"]
    assert call(kernel, "board.tasks.get", {"id": b.id}).order_key == b.order_key
    assert c.title == "c"


def test_restore_goes_to_the_end_when_its_old_key_was_taken(kernel: Kernel) -> None:
    a = make(kernel, "a", column="todo")
    make(kernel, "b", column="todo")
    call(kernel, "board.tasks.delete", {"id": a.id})
    taker = make(kernel, "d", column="todo")
    with kernel.uow() as uow:
        uow.session.execute(
            text("UPDATE tasks SET order_key = :k WHERE id = :i"),
            {"k": a.order_key, "i": str(taker.id)},
        )
    call(kernel, "board.tasks.restore", {"id": a.id})
    assert [t.title for t in board(kernel, column="todo")][-1] == "a"


def test_blank_titles_and_bodies_are_rejected(kernel: Kernel) -> None:
    task = make(kernel, "Real")
    for name, payload in (
        ("board.tasks.create", {"title": "   "}),
        ("board.tasks.update", {"id": task.id, "expected_version": 1, "title": "  \t "}),
        ("board.checklist.add", {"id": task.id, "text": "   "}),
        ("board.comments.add", {"id": task.id, "body": " \n "}),
    ):
        assert error_code(kernel, name, payload) is ErrorCode.INVALID_INPUT


def test_a_move_that_changes_nothing_writes_nothing(kernel: Kernel) -> None:
    a, b, c = (make(kernel, t, column="todo") for t in "abc")
    before = len(kernel.bus.fetch_after(0))
    same = call(kernel, "board.tasks.move", {"id": a.id, "column": "todo", "before_id": b.id})
    last = call(kernel, "board.tasks.move", {"id": c.id, "column": "todo"})
    assert (same.order_key, last.order_key) == (a.order_key, c.order_key)
    assert (same.version, len(same.history)) == (1, 1)  # only the "created" entry
    assert len(kernel.bus.fetch_after(0)) == before  # no task.moved event


def test_an_mcp_client_proposes_board_changes_and_the_owner_decides(kernel: Kernel) -> None:
    mcp = CallerContext(surface=Surface.MCP, actor="mcp")
    task = make(kernel, "Wait for me", column="todo")
    for name, payload in (
        ("board.tasks.create", {"title": "From MCP"}),
        ("board.tasks.move", {"id": str(task.id), "column": "doing"}),
        ("board.comments.add", {"id": str(task.id), "body": "hello"}),
    ):
        held = invoke(kernel, name, payload, mcp)
        assert held.approval is not None and held.output is None, name
    assert [t.title for t in board(kernel)] == ["Wait for me"]
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "todo"
    assert len(call(kernel, "board.proposals.list").proposals) == 3


def test_trash_lists_tasks_beside_notes_and_restores_or_purges_them(kernel: Kernel) -> None:
    note = make_note(kernel, "Trashed note")
    task = make(kernel, "Trashed task")
    call(kernel, "library.notes.delete", {"id": note})
    call(kernel, "board.tasks.delete", {"id": task.id})
    items = call(kernel, "library.trash.list").items
    assert {(i.kind, i.title) for i in items} == {
        ("note", "Trashed note"),
        ("task", "T-0001 Trashed task"),
    }
    restored = call(kernel, "library.trash.restore", {"kind": "task", "id": task.id})
    assert restored.kind == "task" and restored.title == "T-0001 Trashed task"
    assert [t.id for t in board(kernel)] == [task.id]
    call(kernel, "board.tasks.delete", {"id": task.id})
    purged = call(kernel, "library.trash.purge", {"kind": "task", "id": task.id})
    assert purged.kind == "task"
    assert [i.kind for i in call(kernel, "library.trash.list").items] == ["note"]
    assert (
        error_code(kernel, "library.trash.purge", {"kind": "task", "id": task.id})
        is ErrorCode.NOT_FOUND
    )


# --- checklist, comments ----------------------------------------------------------------------


def test_checklist_add_toggle_edit_remove_and_progress(kernel: Kernel) -> None:
    task = make(kernel, "Lists")
    after = call(kernel, "board.checklist.add", {"id": task.id, "text": " one "})
    after = call(kernel, "board.checklist.add", {"id": task.id, "text": "two"})
    assert [(c.text, c.order) for c in after.checklist] == [("one", 1), ("two", 2)]
    one, two = (c.id for c in after.checklist)
    after = call(kernel, "board.checklist.toggle", {"id": task.id, "item_id": one, "done": True})
    assert (after.checklist_done, after.checklist_total) == (1, 2)
    after = call(kernel, "board.checklist.edit", {"id": task.id, "item_id": two, "text": "deux"})
    assert after.checklist[1].text == "deux"
    after = call(kernel, "board.checklist.remove", {"id": task.id, "item_id": one})
    assert [c.text for c in after.checklist] == ["deux"] and after.checklist_done == 0
    assert after.version == 1  # checklist edits are atomic and never conflict with an open form
    assert {h.kind for h in after.history} == {"created", "checklist"}
    gone = {"id": task.id, "item_id": one, "done": True}
    assert error_code(kernel, "board.checklist.toggle", gone) is ErrorCode.NOT_FOUND
    other = make(kernel, "Other")
    foreign = {"id": other.id, "item_id": two, "done": True}
    assert error_code(kernel, "board.checklist.toggle", foreign) is ErrorCode.NOT_FOUND


def test_comment_author_comes_from_the_caller_not_the_payload(kernel: Kernel) -> None:
    task = make(kernel, "Chatty")
    after = call(kernel, "board.comments.add", {"id": task.id, "body": " hello "})
    assert (after.comments[0].author, after.comments[0].body) == ("user", "hello")
    assert after.comment_count == 1
    forged = {"id": task.id, "body": "x", "author": "agent:forged"}
    after = call(kernel, "board.comments.add", forged)
    assert after.comments[1].author == "user"
    held = invoke(kernel, "board.comments.add", {"id": task.id, "body": "agent says"}, AGENT)
    assert (
        held.approval is not None
        and call(kernel, "board.tasks.get", {"id": task.id}).comment_count == 2
    )
    call(
        kernel,
        "approvals.decide",
        {"approval_id": held.approval.approval_id, "decision": "approve"},
    )
    final = call(kernel, "board.tasks.get", {"id": task.id})
    assert final.comments[2].author == "agent:board-keeper"


def test_comments_made_in_the_same_millisecond_keep_the_order_they_were_added(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = make(kernel, "Fast talk")
    tie_timestamps(monkeypatch, "studiolo.modules.board.detail_actions", (2, 3, 1))
    for body in ("one", "two", "three"):
        call(kernel, "board.comments.add", {"id": task.id, "body": body})
    comments = call(kernel, "board.tasks.get", {"id": task.id}).comments
    assert [c.body for c in comments] == ["one", "two", "three"]


def test_approvals_held_in_the_same_millisecond_are_listed_newest_first(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = make(kernel, "Busy agent")
    tie_timestamps(monkeypatch, "studiolo.kernel.approvals", (2, 3, 1))
    held: list[UUID] = []
    for body in ("one", "two", "three"):
        result = invoke(kernel, "board.comments.add", {"id": task.id, "body": body}, AGENT)
        assert result.approval is not None
        held.append(result.approval.approval_id)
    newest_first = held[::-1]
    assert [a.id for a in call(kernel, "approvals.list", {}).approvals] == newest_first
    proposals = call(kernel, "board.proposals.list", {}).proposals
    assert [p.approval_id for p in proposals] == newest_first


def test_approvals_list_total_counts_matches_before_the_limit(kernel: Kernel) -> None:
    task = make(kernel, "Busy agent")
    held: list[UUID] = []
    for body in ("one", "two", "three"):
        result = invoke(kernel, "board.comments.add", {"id": task.id, "body": body}, AGENT)
        assert result.approval is not None
        held.append(result.approval.approval_id)
    call(kernel, "approvals.decide", {"approval_id": held[0], "decision": "deny"})
    pending = call(kernel, "approvals.list", {"status": "pending", "limit": 1})
    assert len(pending.approvals) == 1 and pending.total == 2
    all_rows = call(kernel, "approvals.list", {"limit": 1})
    assert len(all_rows.approvals) == 1 and all_rows.total == 3


# --- notes <-> tasks --------------------------------------------------------------------------


def test_note_links_both_directions_and_trashed_notes(kernel: Kernel) -> None:
    note = make_note(kernel, "Source note")
    task = make(kernel, "Uses the note")
    linked = call(kernel, "board.notes.link", {"id": task.id, "note_id": note})
    assert [(n.id, n.title, n.trashed) for n in linked.notes] == [(note, "Source note", False)]
    assert linked.note_count == 1 and linked.history[-1].kind == "linked"
    again = call(kernel, "board.notes.link", {"id": task.id, "note_id": note})
    assert again.note_count == 1 and len(again.history) == len(linked.history)
    detail = call(kernel, "library.notes.get", {"id": note})
    assert [(t.id, t.ref, t.column) for t in detail.linked_tasks] == [(task.id, "T-0001", "inbox")]
    assert [t.id for t in call(kernel, "board.tasks.for_note", {"note_id": note}).tasks] == [
        task.id
    ]
    call(kernel, "library.notes.delete", {"id": note})
    assert call(kernel, "board.tasks.get", {"id": task.id}).notes[0].trashed is True
    gone = {"id": make(kernel, "Late").id, "note_id": note}
    assert error_code(kernel, "board.notes.link", gone) is ErrorCode.NOT_FOUND  # trashed note
    call(kernel, "library.notes.restore", {"id": note})
    unlinked = call(kernel, "board.notes.unlink", {"id": task.id, "note_id": note})
    assert unlinked.notes == [] and unlinked.history[-1].kind == "unlinked"
    assert call(kernel, "library.notes.get", {"id": note}).linked_tasks == []
    call(kernel, "board.notes.unlink", {"id": task.id, "note_id": note})  # no link: a no-op


def test_deleting_a_task_hides_it_from_the_note_and_purging_a_note_drops_the_link(
    kernel: Kernel,
) -> None:
    note = make_note(kernel)
    task = make(kernel, "Linked", note_ids=[note])
    call(kernel, "board.tasks.delete", {"id": task.id})
    assert call(kernel, "library.notes.get", {"id": note}).linked_tasks == []
    call(kernel, "board.tasks.restore", {"id": task.id})
    call(kernel, "library.notes.delete", {"id": note})
    call(kernel, "library.notes.purge", {"id": note})
    assert call(kernel, "board.tasks.get", {"id": task.id}).notes == []


# --- agents, proposals, the approval gate --------------------------------------------------------


def test_agent_reads_freely_but_its_writes_wait_for_approval(kernel: Kernel) -> None:
    task = make(kernel, "Pin the model", column="todo")
    listed = invoke(kernel, "board.tasks.list", {}, AGENT)
    assert listed.output is not None and listed.approval is None
    got = invoke(kernel, "board.tasks.get", {"id": str(task.id)}, AGENT)
    assert got.output is not None
    held = invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"}, AGENT)
    assert held.approval is not None and held.output is None
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "todo"  # nothing moved yet
    edit = {"id": str(task.id), "expected_version": task.version, "title": "x"}
    assert invoke(kernel, "board.tasks.update", edit, AGENT).approval is not None
    assert call(kernel, "board.tasks.get", {"id": task.id}).title == "Pin the model"
    created = invoke(kernel, "board.tasks.create", {"title": "Agent idea"}, AGENT)
    assert created.approval is not None and len(board(kernel)) == 1


def test_agent_cannot_reach_human_only_actions(kernel: Kernel) -> None:
    task = make(kernel, "Guarded")
    for name, payload in (
        ("board.tasks.delete", {"id": str(task.id)}),
        ("board.tasks.purge", {"id": str(task.id)}),
        ("board.tasks.duplicate", {"id": str(task.id)}),
        ("board.checklist.add", {"id": str(task.id), "text": "x"}),
        ("board.notes.link", {"id": str(task.id), "note_id": str(task.id)}),
        ("board.proposals.list", {}),
    ):
        with pytest.raises(AppError) as err:
            invoke(kernel, name, payload, AGENT)
        assert err.value.code is ErrorCode.SURFACE_NOT_EXPOSED, name
    mcp = CallerContext(surface=Surface.MCP, actor="mcp:client")
    assert invoke(kernel, "board.tasks.list", {}, mcp).output is not None
    with pytest.raises(AppError) as hidden:
        invoke(kernel, "board.tasks.delete", {"id": str(task.id)}, mcp)
    assert hidden.value.code is ErrorCode.SURFACE_NOT_EXPOSED


def test_tainted_caller_always_asks_even_for_a_move(kernel: Kernel) -> None:
    task = make(kernel, "Tainted")
    ui_tainted = CallerContext(surface=Surface.UI, actor="user", tainted=True)
    held = invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "done"}, ui_tainted)
    assert held.approval is not None
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "inbox"


def test_proposals_describe_what_the_agent_wants(kernel: Kernel) -> None:
    task = make(kernel, "Pin the model", column="todo")
    invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"}, AGENT)
    invoke(kernel, "board.tasks.create", {"title": "Idea", "column": "todo"}, AGENT)
    invoke(kernel, "board.comments.add", {"id": str(task.id), "body": "hm"}, AGENT)
    proposals = call(kernel, "board.proposals.list").proposals
    by_action = {p.action: p for p in proposals}
    move = by_action["board.tasks.move"]
    assert move.summary == "move T-0001 to Doing" and move.task_id == task.id
    assert move.column == "doing" and move.actor == "agent:board-keeper"
    assert by_action["board.tasks.create"].summary == "add “Idea” in To do"
    assert by_action["board.tasks.create"].task_id is None
    assert by_action["board.comments.add"].summary == "comment on T-0001"


def test_a_new_task_proposal_without_a_column_says_inbox(kernel: Kernel) -> None:
    invoke(kernel, "board.tasks.create", {"title": "Idea"}, AGENT)
    proposal = call(kernel, "board.proposals.list").proposals[0]
    assert proposal.summary == "add “Idea” in Inbox" and proposal.column == "inbox"


def test_approving_an_update_that_clears_the_due_date_clears_only_that(kernel: Kernel) -> None:
    task = call(kernel, "board.tasks.create", {"title": "Visa", "due": "2026-12-30"})
    asked = {"id": str(task.id), "expected_version": 1, "due": None}
    held = invoke(kernel, "board.tasks.update", asked, AGENT)
    assert held.approval is not None
    decision = {"approval_id": held.approval.approval_id, "decision": "approve"}
    call(kernel, "approvals.decide", decision)
    after = call(kernel, "board.tasks.get", {"id": task.id})
    assert after.due is None and after.title == "Visa" and after.priority == "should"


def test_approving_an_update_changes_only_what_the_agent_asked(kernel: Kernel) -> None:
    task = call(kernel, "board.tasks.create", {"title": "Visa", "due": "2026-12-30"})
    asked = {"id": str(task.id), "expected_version": 1, "priority": "must"}
    held = invoke(kernel, "board.tasks.update", asked, AGENT)
    assert held.approval is not None
    decision = {"approval_id": held.approval.approval_id, "decision": "approve"}
    call(kernel, "approvals.decide", decision)
    after = call(kernel, "board.tasks.get", {"id": task.id})
    assert after.priority == "must"
    assert str(after.due) == "2026-12-30" and after.title == "Visa"


def test_an_update_proposal_says_what_will_change(kernel: Kernel) -> None:
    task = make(kernel, "Repair the bike")
    edits = [
        {"due": "2026-12-21"},
        {"due": None},
        {"title": "Fix the bike", "priority": "must"},
        {"column": "doing", "owner": "Su", "description": "new"},
        {"owner": "  "},
        {"title": None},
    ]
    for edit in edits:
        asked = {"id": str(task.id), "expected_version": 1, **edit}
        invoke(kernel, "board.tasks.update", asked, AGENT)
    summaries = [p.summary for p in call(kernel, "board.proposals.list").proposals]
    assert sorted(summaries) == sorted([
        "change T-0001: set the due date to 21 Dec 2026",
        "change T-0001: clear the due date",
        "change T-0001: rename it to “Fix the bike”, make it a Must",
        "change T-0001: move it to Doing, give it to Su, edit its description",
        "change T-0001: take its owner off",
        "change T-0001: save it unchanged",
    ])  # fmt: skip


def test_approving_a_proposal_runs_it_exactly_once(kernel: Kernel) -> None:
    task = make(kernel, "Pin the model", column="todo")
    held = invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"}, AGENT)
    assert held.approval is not None
    approval_id = held.approval.approval_id
    decided = call(kernel, "approvals.decide", {"approval_id": approval_id, "decision": "approve"})
    assert decided.status is ApprovalStatus.APPROVED
    assert dump(decided)["result"]["column"] == "doing"
    after = call(kernel, "board.tasks.get", {"id": task.id})
    assert after.column == "doing" and after.history[-1].actor == "agent:board-keeper"
    assert call(kernel, "board.proposals.list").proposals == []
    assert (
        error_code(kernel, "approvals.decide", {"approval_id": approval_id, "decision": "approve"})
        is ErrorCode.APPROVAL_ALREADY_DECIDED
    )
    assert [h.kind for h in after.history].count("moved") == 1


def test_denying_a_proposal_changes_nothing(kernel: Kernel) -> None:
    task = make(kernel, "Stay put", column="todo")
    held = invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "done"}, AGENT)
    assert held.approval is not None
    call(kernel, "approvals.decide", {"approval_id": held.approval.approval_id, "decision": "deny"})
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "todo"
    assert call(kernel, "board.proposals.list").proposals == []


def test_approved_create_makes_the_task_with_the_agent_as_author(kernel: Kernel) -> None:
    held = invoke(kernel, "board.tasks.create", {"title": "From agent", "column": "todo"}, AGENT)
    assert held.approval is not None
    call(
        kernel,
        "approvals.decide",
        {"approval_id": held.approval.approval_id, "decision": "approve"},
    )
    (task,) = board(kernel)
    detail = call(kernel, "board.tasks.get", {"id": task.id})
    assert detail.title == "From agent" and detail.history[0].actor == "agent:board-keeper"


def test_approving_a_proposal_for_a_trashed_task_fails_and_stays_pending(kernel: Kernel) -> None:
    task = make(kernel, "Gone soon", column="todo")
    held = invoke(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"}, AGENT)
    assert held.approval is not None
    call(kernel, "board.tasks.delete", {"id": task.id})
    approve = {"approval_id": held.approval.approval_id, "decision": "approve"}
    assert error_code(kernel, "approvals.decide", approve) is ErrorCode.NOT_FOUND
    assert len(call(kernel, "board.proposals.list").proposals) == 1  # still there to Reject
    call(kernel, "approvals.decide", {**approve, "decision": "deny"})
    assert call(kernel, "board.proposals.list").proposals == []


def test_a_retried_agent_move_with_one_key_holds_one_approval(kernel: Kernel) -> None:
    task = make(kernel, "Retry", column="todo")
    keyed = CallerContext(surface=Surface.AGENT, actor="agent:retry", idempotency_key="move-1")
    payload = {"id": str(task.id), "column": "doing"}
    first = invoke(kernel, "board.tasks.move", payload, keyed)
    second = invoke(kernel, "board.tasks.move", payload, keyed)
    assert first.approval is not None and second.approval is not None
    assert first.approval.approval_id == second.approval.approval_id
    assert len(call(kernel, "board.proposals.list").proposals) == 1


# --- events -------------------------------------------------------------------------------------


def test_board_writes_emit_task_events(kernel: Kernel) -> None:
    task = make(kernel, "Eventful")
    call(
        kernel, "board.tasks.update", {"id": task.id, "expected_version": 1, "title": "Eventful 2"}
    )
    call(kernel, "board.tasks.move", {"id": task.id, "column": "doing"})
    call(kernel, "board.checklist.add", {"id": task.id, "text": "x"})
    call(kernel, "board.tasks.duplicate", {"id": task.id})
    call(kernel, "board.tasks.delete", {"id": task.id})
    call(kernel, "board.tasks.restore", {"id": task.id})
    call(kernel, "board.tasks.delete", {"id": task.id})
    call(kernel, "board.tasks.purge", {"id": task.id})
    events = [e for e in kernel.bus.fetch_after(0) if e.topic.startswith("task.")]
    assert [e.topic for e in events] == [
        "task.created", "task.updated", "task.moved", "task.updated", "task.created",
        "task.trashed", "task.restored", "task.trashed", "task.purged",
    ]  # fmt: skip
    assert events[0].payload == {"id": str(task.id), "ref": "T-0001"}


def test_a_failed_action_emits_no_event_and_leaves_no_trace(kernel: Kernel) -> None:
    task = make(kernel, "Rollback")
    before = len(kernel.bus.fetch_after(0))
    stray = {"id": task.id, "column": "doing", "before_id": "22222222-2222-2222-2222-222222222222"}
    assert error_code(kernel, "board.tasks.move", stray) is ErrorCode.CONFLICT
    assert len(kernel.bus.fetch_after(0)) == before
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "inbox"


def test_the_board_survives_a_vault_reindex(kernel: Kernel) -> None:
    note = make_note(kernel)
    task = make(kernel, "Linked", note_ids=[note])
    call(kernel, "vault.reindex", {"force": True})
    assert [n.id for n in call(kernel, "board.tasks.get", {"id": task.id}).notes] == [note]


# --- the helper the browser tests use to play an agent --------------------------------------------


def test_the_browser_test_helper_files_a_proposal_without_moving_anything(kernel: Kernel) -> None:
    from tests.e2e_board_agent import propose_move

    task = make(kernel, "Helper target", column="todo")
    approval_id = propose_move(kernel, "Helper target", "doing", "agent:board-keeper")
    (proposal,) = call(kernel, "board.proposals.list").proposals
    assert str(proposal.approval_id) == approval_id and proposal.task_id == task.id
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "todo"
    with pytest.raises(SystemExit):
        propose_move(kernel, "No such task", "doing", "agent:board-keeper")
