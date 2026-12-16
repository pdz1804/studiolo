"""Approval cards: what a held write would change, against the data as it is now."""

import time
from typing import Any

import pytest
from sqlalchemy import text
from tests.lib_helpers import call

from studiolo.contracts.approvals import ApprovalPreview, ApprovalStatus, DiffPiece
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.kernel.change_preview import SHORTENED, shortened, word_diff

AGENT = CallerContext(surface=Surface.AGENT, actor="agent:board-keeper")


def make(kernel: Kernel, title: str = "Task", **fields: Any) -> Any:
    return call(kernel, "board.tasks.create", {"title": title, **fields})


def hold(kernel: Kernel, action: str, payload: dict[str, Any]) -> Any:
    held = invoke(kernel, action, payload, AGENT).approval
    assert held is not None
    return held.approval_id


def preview_of(kernel: Kernel, approval_id: Any) -> ApprovalPreview:
    listed = call(kernel, "approvals.list", {}).approvals
    (found,) = [a for a in listed if a.id == approval_id]
    assert found.preview is not None
    return found.preview


def by_key(preview: ApprovalPreview) -> dict[str, Any]:
    return {f.key: f for f in preview.fields}


def decide(kernel: Kernel, approval_id: Any, decision: str) -> Any:
    return call(kernel, "approvals.decide", {"approval_id": approval_id, "decision": decision})


# --- the text diff ----------------------------------------------------------------------------


def diff(before: str, after: str) -> list[DiffPiece]:
    pieces = word_diff(before, after)
    assert pieces is not None
    return pieces


def rejoin(pieces: list[DiffPiece]) -> tuple[str, str]:
    """The old text (without what arrived) and the new text (without what went)."""
    old = "".join(p.text for p in pieces if p.op != "add")
    new = "".join(p.text for p in pieces if p.op != "del")
    return old, new


def test_word_diff_keeps_removes_and_adds_words_and_joins_back() -> None:
    pieces = diff("Read chapter 1 of the outline.", "Read chapters 1 to 4 of the outline.")
    assert rejoin(pieces) == (
        "Read chapter 1 of the outline.",
        "Read chapters 1 to 4 of the outline.",
    )
    assert any(p.op == "del" and "chapter" in p.text for p in pieces)
    assert any(p.op == "add" and "chapters" in p.text for p in pieces)
    assert [p.op for p in diff("same words", "same words")] == ["keep"]


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("", ""),
        ("", "new"),
        ("gone", ""),
        ("a b", "a  b"),  # white space only
        ("a b\n", "a b\n\n"),
        ("Học tiếng Việt qua phố. Đường Sài Gòn!", "Học tiếng Việt qua phố cổ. Đường Sài Gòn?"),
        ("Ổn định\r\nđã xong", "Ổn định\r\nchưa xong"),
    ],
)
def test_word_diff_always_rejoins_to_both_texts(before: str, after: str) -> None:
    assert rejoin(diff(before, after)) == (before, after)
    if before == after:
        assert all(p.op == "keep" for p in diff(before, after))


def test_a_huge_text_is_not_diffed_and_is_cut_with_a_mark() -> None:
    long = "word " * 5000
    assert word_diff(long, long + "x") is None
    shown = shortened(long)
    assert len(shown) < len(long) and shown.endswith(SHORTENED)
    assert shortened("short") == "short"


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
    for record in call(kernel, "approvals.list", {}).approvals:
        assert record.preview is None or record.preview.fields == []
    # Still pending, the same request does carry its full diff.
    pending = hold(
        kernel,
        "board.tasks.update",
        {**edit, "expected_version": 2, "title": "X", "description": "fresh"},
    )
    assert [f.key for f in preview_of(kernel, pending).fields] == ["title", "description"]


def test_a_long_description_with_scattered_edits_lists_quickly_and_stays_small(
    kernel: Kernel,
) -> None:
    sentences = [f"Sentence number {i} says something plain." for i in range(700)]
    before = " ".join(sentences)  # about 5,000 words, well over the cap per side
    assert len(before.split()) > 4_000
    task = make(kernel, "Big", description=before)
    after_sentences = [
        s.replace("plain", "clear") if i % 40 == 0 else s for i, s in enumerate(sentences)
    ]
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "description": " ".join(after_sentences)},
    )
    started = time.monotonic()
    listed = call(kernel, "approvals.list", {})
    assert time.monotonic() - started < 3
    (found,) = [a for a in listed.approvals if a.id == approval]
    assert found.preview is not None
    (field,) = found.preview.fields
    # Past the cap: both sides are cut with a mark and no word diff is sent.
    assert field.diff is None and field.before is not None and field.after is not None
    assert field.before.endswith(SHORTENED) and field.after.endswith(SHORTENED)
    assert len(listed.model_dump_json()) < 60_000


def test_scattered_edits_inside_the_cap_get_a_word_diff_quickly() -> None:
    sentences = [f"Sentence number {i} says something plain." for i in range(150)]
    after = [s.replace("plain", "clear") if i % 10 == 0 else s for i, s in enumerate(sentences)]
    started = time.monotonic()
    pieces = diff(" ".join(sentences), " ".join(after))
    assert time.monotonic() - started < 2
    assert rejoin(pieces) == (" ".join(sentences), " ".join(after))
    assert sum(p.op == "add" for p in pieces) == 15


# --- older and unknown requests ---------------------------------------------------------------


def test_an_action_that_cannot_describe_itself_has_no_preview(kernel: Kernel) -> None:
    held = invoke(
        kernel, "test.write_note", {"path": "notes/x.md", "title": "T", "body": "b"}, AGENT
    ).approval
    assert held is not None
    (record,) = [
        a for a in call(kernel, "approvals.list", {}).approvals if a.id == held.approval_id
    ]
    assert record.preview is None
    assert record.input["title"] == "T"  # the card falls back to the plain input


def test_a_stored_request_that_no_longer_fits_its_action_falls_back(kernel: Kernel) -> None:
    task = make(kernel, "Old")
    approval = hold(kernel, "board.tasks.move", {"id": str(task.id), "column": "doing"})
    with kernel.uow(write=True) as uow:
        uow.session.execute(
            text("UPDATE approvals SET input_json = :j WHERE id = :i"),
            {"j": '{"id": "not-an-id"}', "i": str(approval)},
        )
    (record,) = [a for a in call(kernel, "approvals.list", {}).approvals if a.id == approval]
    assert record.preview is None


def test_the_board_proposals_carry_the_same_preview(kernel: Kernel) -> None:
    task = make(kernel, "Shared", description="a b c")
    approval = hold(
        kernel,
        "board.tasks.update",
        {"id": str(task.id), "expected_version": 1, "description": "a x c"},
    )
    (proposal,) = call(kernel, "board.proposals.list").proposals
    assert proposal.approval_id == approval and proposal.preview is not None
    assert proposal.preview == preview_of(kernel, approval)
