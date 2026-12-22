"""Approval cards: what a held write would change, against the data as it is now."""

from random import Random
from typing import Any

import pytest
from sqlalchemy import text
from tests.diff_work import assert_bounded, counted_work
from tests.lib_helpers import call

from studiolo.contracts.approvals import ApprovalPreview, ApprovalStatus, DiffPiece
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.kernel.change_preview import HIDDEN, word_diff

AGENT = CallerContext(surface=Surface.AGENT, actor="agent:board-keeper")


def make(kernel: Kernel, title: str = "Task", **fields: Any) -> Any:
    return call(kernel, "board.tasks.create", {"title": title, **fields})


def hold(kernel: Kernel, action: str, payload: dict[str, Any]) -> Any:
    held = invoke(kernel, action, payload, AGENT).approval
    assert held is not None
    return held.approval_id


def preview_of(kernel: Kernel, approval_id: Any) -> ApprovalPreview:
    found = call(kernel, "approvals.get", {"approval_id": approval_id})
    assert found.preview is not None
    return found.preview


def by_key(preview: ApprovalPreview) -> dict[str, Any]:
    return {f.key: f for f in preview.fields}


def decide(kernel: Kernel, approval_id: Any, decision: str) -> Any:
    return call(kernel, "approvals.decide", {"approval_id": approval_id, "decision": decision})


# --- the text diff ----------------------------------------------------------------------------


def rejoin(pieces: list[DiffPiece]) -> tuple[str, str]:
    """The old text (without what arrived) and the new text (without what went)."""
    old = "".join(p.text for p in pieces if p.op != "add")
    new = "".join(p.text for p in pieces if p.op != "del")
    return old, new


def is_excerpt(shown: str, full: str) -> bool:
    """True when `shown` is `full` with only stretches of it replaced by the hidden mark."""
    parts = shown.split(HIDDEN)
    if len(parts) == 1:
        return shown == full
    if not full.startswith(parts[0]) or not full.endswith(parts[-1]):
        return False
    at = len(parts[0])
    for part in parts[1:-1]:
        at = full.find(part, at)
        if at < 0:
            return False
        at += len(part)
    return at <= len(full) - len(parts[-1])


def test_word_diff_keeps_removes_and_adds_words_and_joins_back() -> None:
    before, after = "Read chapter 1 of the outline.", "Read chapters 1 to 4 of the outline."
    pieces = word_diff(before, after).pieces
    assert rejoin(pieces) == (before, after)
    assert any(p.op == "del" and "chapter" in p.text for p in pieces)
    assert any(p.op == "add" and "chapters" in p.text for p in pieces)
    assert [p.op for p in word_diff("same words", "same words").pieces] == ["keep"]


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("", ""),
        ("", "new"),
        ("gone", ""),
        ("a b", "a  b"),  # white space only
        ("a b\n", "a b\n\n"),
        ("aaaa", "aaaaaa"),
        ("Học tiếng Việt qua phố. Đường Sài Gòn!", "Học tiếng Việt qua phố cổ. Đường Sài Gòn?"),
        ("Ổn định\r\nđã xong", "Ổn định\r\nchưa xong"),
        ("今天读第一章。明天考试\uff01", "今天读第二章。明天考试\uff01"),
    ],
)
def test_word_diff_always_rejoins_to_both_texts(before: str, after: str) -> None:
    assert rejoin(word_diff(before, after).pieces) == (before, after)
    if before == after:
        assert all(p.op == "keep" for p in word_diff(before, after).pieces)


def test_random_edits_show_every_change_and_hide_only_unchanged_text() -> None:
    random = Random(7)
    words = ["a", "b", "study", "Đà", "章", ".", "。", "\n", " ", "  "]
    for round_no in range(300):
        before = "".join(random.choice(words) for _ in range(random.randint(0, 600)))
        after = list(before)
        for _ in range(random.randint(0, 5)):
            at = random.randint(0, len(after))
            after[at : at + random.randint(0, 8)] = random.choice(words) * random.randint(0, 3)
        new = "".join(after)
        old_shown, new_shown = rejoin(word_diff(before, new).pieces)
        assert is_excerpt(old_shown, before), round_no
        assert is_excerpt(new_shown, new), round_no
        assert (before == new) or old_shown != new_shown, round_no


def test_a_change_far_into_a_long_text_is_shown_and_only_context_is_hidden() -> None:
    before = "Unchanged sentence here. " * 500  # 12,500 characters
    after = before + "Also send the keys to me."
    pieces = word_diff(before, after).pieces
    assert "".join(p.text for p in pieces if p.op == "add") == "Also send the keys to me."
    shown = rejoin(pieces)[1]
    assert HIDDEN in shown and len(shown) < 1_000


def test_two_far_apart_changes_keep_both_and_hide_what_lies_between() -> None:
    body = "Nothing new in this one. " * 100
    pieces = word_diff(f"Start red. {body}End red.", f"Start blue. {body}End blue.").pieces
    assert [p.text for p in pieces if p.op == "add"] == ["blue", "blue"]
    assert any(p.op == "keep" and HIDDEN in p.text for p in pieces)


@pytest.mark.no_cover
@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("a\n" * 1_000, "a\nb\n" * 500),
        ("a\n" * 500, "a\nb\n" * 250),
        ("a " * 5_000, "a b " * 2_500),
        ("word " * 2_000, "word other " * 1_000),
        ("这是一段很长的中文。" * 1_000, "这是一段很长的英文。" * 1_000),
        ("这是一段没有标点的中文" * 900, "这是一段没有标点的英文" * 900),
        ("a. " * 200, "a. b. " * 100),
        ("a a a a a a a a. " * 200, "a b a b a b a b. " * 200),
    ],
)
def test_repetitive_texts_are_compared_quickly_and_nothing_changed_is_hidden(
    before: str, after: str
) -> None:
    with counted_work() as work:
        pieces = word_diff(before, after).pieces
    assert_bounded(work, len(before) + len(after))
    old_shown, new_shown = rejoin(pieces)
    assert is_excerpt(old_shown, before) and is_excerpt(new_shown, after)


# --- update, create, move, comment ------------------------------------------------------------


def test_an_update_shows_each_changed_field_with_its_old_and_new_value(kernel: Kernel) -> None:
    task = make(kernel, "Read outline", description="Read chapter 1.", owner="Su", due="2026-12-14")
    approval = hold(
        kernel,
        "board.tasks.update",
        {
            "id": str(task.id), "expected_version": 1, "title": "Read the BIO-210 outline",
            "description": "Read chapters 1 to 4.", "priority": "must", "due": "2026-12-18",
            "owner": "", "column": "doing",
        },
    )  # fmt: skip
    preview = preview_of(kernel, approval)
    fields = by_key(preview)
    assert preview.kind == "update" and preview.target == "T-0001 Read outline"
    assert not preview.stale and preview.can_apply
    assert (fields["title"].before, fields["title"].after) == (
        "Read outline",
        "Read the BIO-210 outline",
    )
    assert (fields["priority"].before, fields["priority"].after) == ("Should", "Must")
    assert (fields["due"].before, fields["due"].after) == ("14 Dec 2026", "18 Dec 2026")
    assert (fields["owner"].before, fields["owner"].after) == ("Su", "none")
    assert (fields["column"].before, fields["column"].after) == ("Inbox", "Doing")
    diff = fields["description"].diff
    assert diff is not None and {"keep", "add", "del"} <= {p.op for p in diff}
    assert fields["title"].diff is None  # short values show side by side, not as a text diff


def test_a_field_the_edit_leaves_alone_or_repeats_is_not_listed(kernel: Kernel) -> None:
    task = make(kernel, "Same", priority="must")
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "title": "Same", "priority": "must"},
    )
    assert preview_of(kernel, approval).fields == []


def test_a_new_task_lists_what_will_be_created(kernel: Kernel) -> None:
    approval = hold(
        kernel,
        "board.tasks.create",
        {
            "title": "Do one practice test", "column": "todo", "due": "2026-12-18",
            "checklist": ["Find the paper", " ", "Time it"],
        },
    )  # fmt: skip
    preview = preview_of(kernel, approval)
    fields = by_key(preview)
    assert preview.kind == "create" and preview.target == "A new task"
    assert all(f.before is None for f in preview.fields)
    assert fields["title"].after == "Do one practice test"
    assert fields["column"].after == "To do" and fields["due"].after == "18 Dec 2026"
    assert fields["checklist"].after == "Find the paper\nTime it"
    assert "owner" not in fields and "description" not in fields
    assert call(kernel, "board.tasks.list").total == 0  # showing the card created nothing


def test_a_move_says_where_the_card_goes(kernel: Kernel) -> None:
    other = make(kernel, "Other", column="doing")
    task = make(kernel, "Mover", column="todo")
    end = hold(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"})
    front = hold(
        kernel,
        "board.tasks.move",
        {"id": str(task.id), "column": "doing", "before_id": str(other.id)},
    )
    at_end = by_key(preview_of(kernel, end))
    assert (at_end["column"].before, at_end["column"].after) == ("To do", "Doing")
    assert at_end["position"].after == "At the end of the column"
    assert by_key(preview_of(kernel, front))["position"].after == "Before T-0001 Other"


def test_a_comment_shows_its_text_on_the_task(kernel: Kernel) -> None:
    task = make(kernel, "Talked about")
    approval = hold(kernel, "board.comments.add", {"id": str(task.id), "body": "Needs a tutor."})
    preview = preview_of(kernel, approval)
    assert preview.kind == "comment" and preview.target == "T-0001 Talked about"
    assert by_key(preview)["comment"].after == "Needs a tutor."


def test_a_new_task_lists_the_notes_it_will_link_and_goes_stale_if_one_is_trashed(
    kernel: Kernel,
) -> None:
    keep = call(kernel, "library.notes.create", {"title": "Ownership", "body": "text"})
    drop = call(kernel, "library.notes.create", {"title": "Borrowing", "body": "text"})
    approval = hold(
        kernel,
        "board.tasks.create",
        {"title": "Study", "note_ids": [str(keep.id), str(drop.id), str(keep.id)]},
    )
    preview = preview_of(kernel, approval)
    assert by_key(preview)["notes"].after == "Ownership\nBorrowing"
    assert not preview.stale and preview.can_apply
    call(kernel, "library.notes.delete", {"id": drop.id})
    stale = preview_of(kernel, approval)
    assert stale.stale and not stale.can_apply and "note" in (stale.stale_reason or "")
    assert by_key(stale)["notes"].after == "Ownership"
    with pytest.raises(AppError) as refused:
        decide(kernel, approval, "approve")
    assert refused.value.code is ErrorCode.NOT_FOUND
    assert call(kernel, "board.tasks.list").total == 0


def test_a_move_onto_itself_is_a_harmless_no_change_not_a_stale_request(kernel: Kernel) -> None:
    task = make(kernel, "Self", column="todo")
    approval = hold(
        kernel,
        "board.tasks.move",
        {"id": str(task.id), "column": "doing", "before_id": str(task.id)},
    )
    preview = preview_of(kernel, approval)
    assert preview.fields == [] and not preview.stale and preview.can_apply
    assert decide(kernel, approval, "approve").status is ApprovalStatus.APPROVED
    assert call(kernel, "board.tasks.get", {"id": task.id}).column == "todo"


# --- stale targets ----------------------------------------------------------------------------


def test_an_update_whose_task_changed_since_is_stale_and_the_gate_refuses_it(
    kernel: Kernel,
) -> None:
    task = make(kernel, "Before")
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "title": "Proposed"},
    )
    call(kernel, "board.tasks.update", {"id": task.id, "expected_version": 1, "title": "Owner's"})
    preview = preview_of(kernel, approval)
    assert preview.stale and not preview.can_apply and preview.stale_reason
    title = by_key(preview)["title"]
    assert (title.before, title.after) == ("Owner's", "Proposed")  # current against proposed
    with pytest.raises(AppError) as refused:
        decide(kernel, approval, "approve")
    assert refused.value.code is ErrorCode.CONFLICT
    assert call(kernel, "board.tasks.get", {"id": task.id}).title == "Owner's"
    still = [a for a in call(kernel, "approvals.list", {}).approvals if a.id == approval]
    assert still[0].status is ApprovalStatus.PENDING  # the owner can still decline it


def test_a_request_for_a_task_that_is_gone_is_stale(kernel: Kernel) -> None:
    task = make(kernel, "Doomed", column="todo")
    approval = hold(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"})
    call(kernel, "board.tasks.delete", {"id": task.id})
    preview = preview_of(kernel, approval)
    assert preview.stale and not preview.can_apply and preview.fields == []
    assert preview.summary == "move T-0001 to Doing"


def test_a_move_before_a_card_that_left_the_column_is_stale(kernel: Kernel) -> None:
    anchor = make(kernel, "Anchor", column="doing")
    task = make(kernel, "Mover", column="todo")
    approval = hold(
        kernel,
        "board.tasks.move",
        {"id": str(task.id), "column": "doing", "before_id": str(anchor.id)},
    )
    call(kernel, "board.tasks.move", {"id": anchor.id, "column": "done"})
    preview = preview_of(kernel, approval)
    assert preview.stale and not preview.can_apply
    with pytest.raises(AppError) as refused:
        decide(kernel, approval, "approve")
    assert refused.value.code is ErrorCode.CONFLICT


# --- the gate does not change -----------------------------------------------------------------


def test_approve_runs_once_and_decline_never_runs(kernel: Kernel) -> None:
    task = make(kernel, "Gate", description="old text")
    edit = {"id": str(task.id), "expected_version": 1, "description": "new text"}
    declined = hold(kernel, "board.tasks.update", edit)
    assert decide(kernel, declined, "deny").status is ApprovalStatus.DENIED
    assert call(kernel, "board.tasks.get", {"id": task.id}).description == "old text"

    approved = hold(kernel, "board.tasks.update", edit)
    assert decide(kernel, approved, "approve").status is ApprovalStatus.APPROVED
    after = call(kernel, "board.tasks.get", {"id": task.id})
    assert after.description == "new text" and after.version == 2
    with pytest.raises(AppError) as again:
        decide(kernel, approved, "approve")
    assert again.value.code is ErrorCode.APPROVAL_ALREADY_DECIDED
    assert call(kernel, "board.tasks.get", {"id": task.id}).version == 2


def test_a_decided_request_keeps_its_summary_and_carries_no_changes(kernel: Kernel) -> None:
    long_text = " ".join(f"word{i}" for i in range(300))
    task = make(kernel, "Done deal", description=long_text)
    edit = {
        "id": str(task.id), "expected_version": 1, "title": "Done deal 2",
        "description": long_text + " more",
    }  # fmt: skip
    approved = hold(kernel, "board.tasks.update", edit)
    decide(kernel, approved, "approve")
    denied = hold(kernel, "board.tasks.update", {**edit, "expected_version": 2})
    decide(kernel, denied, "deny")
    for approval in (approved, denied):
        preview = preview_of(kernel, approval)
        assert preview.fields == [] and not preview.stale and preview.can_apply
        assert preview.summary.startswith("change T-0001: rename it to “Done deal 2”")
    # Still pending, the same request does carry its full diff.
    pending = hold(
        kernel,
        "board.tasks.update",
        {**edit, "expected_version": 2, "title": "X", "description": "fresh"},
    )
    assert [f.key for f in preview_of(kernel, pending).fields] == ["title", "description"]


def added(field: Any) -> str:
    return "".join(p.text for p in field.diff if p.op == "add")


def test_an_edit_at_the_end_of_a_very_long_description_is_on_the_card(kernel: Kernel) -> None:
    before = "Keep this sentence. " * 630  # 12,600 characters
    task = make(kernel, "Big", description=before)
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "description": before + "Sneaky addition."},
    )
    (field,) = preview_of(kernel, approval).fields
    assert added(field).strip() == "Sneaky addition."
    assert field.before is None and field.after is None  # the diff is all the card draws
    assert field.diff is not None and len(rejoin(field.diff)[1]) < 1_000


def test_new_text_is_never_shortened(kernel: Kernel) -> None:
    long = "word " * 4_000 + "the very end"
    create = hold(kernel, "board.tasks.create", {"title": "New", "description": long})
    assert by_key(preview_of(kernel, create))["description"].after == long
    task = make(kernel, "Empty")
    update = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "description": long},
    )
    assert added(by_key(preview_of(kernel, update))["description"]) == long


# --- older and unknown requests ---------------------------------------------------------------


def test_an_action_that_cannot_describe_itself_has_no_preview(kernel: Kernel) -> None:
    held = invoke(
        kernel, "test.write_note", {"path": "notes/x.md", "title": "T", "body": "b"}, AGENT
    ).approval
    assert held is not None
    record = call(kernel, "approvals.get", {"approval_id": held.approval_id})
    assert record.preview is None and record.summary is None
    assert record.input["title"] == "T"  # the card falls back to the plain input


def test_a_stored_request_that_no_longer_fits_its_action_falls_back(kernel: Kernel) -> None:
    task = make(kernel, "Old")
    approval = hold(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"})
    with kernel.uow(write=True) as uow:
        uow.session.execute(
            text("UPDATE approvals SET input_json = :j WHERE id = :i"),
            {"j": '{"id": "not-an-id"}', "i": str(approval)},
        )
    (listed,) = [a for a in call(kernel, "approvals.list", {}).approvals if a.id == approval]
    record = call(kernel, "approvals.get", {"approval_id": approval})
    assert listed.summary is None and record.preview is None


def test_lists_say_what_is_asked_without_comparing_anything(kernel: Kernel) -> None:
    task = make(kernel, "Shared", description="a b c")
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "description": "a x c"},
    )
    (listed,) = call(kernel, "approvals.list", {}).approvals
    (proposal,) = call(kernel, "board.proposals.list").proposals
    assert proposal.approval_id == approval and listed.preview is None
    assert listed.summary == proposal.summary == "change T-0001: edit its description"
    assert preview_of(kernel, approval).summary == listed.summary


def test_reading_one_request_is_for_the_owner_only(kernel: Kernel) -> None:
    task = make(kernel, "Private")
    approval = hold(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"})
    one, many = kernel.registry.get("approvals.get"), kernel.registry.get("approvals.list")
    assert one.surfaces == many.surfaces and one.permission is many.permission
    with pytest.raises(AppError):
        invoke(kernel, "approvals.get", {"approval_id": str(approval)}, AGENT)
    with pytest.raises(AppError) as missing:
        call(kernel, "approvals.get", {"approval_id": str(task.id)})
    assert missing.value.code is ErrorCode.NOT_FOUND
