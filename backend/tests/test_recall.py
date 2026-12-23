"""Spaced review: the SM-2 step and the due list, on a fake clock."""

from datetime import date, datetime

import pytest
from tests.fake_clock import FakeClock
from tests.lib_helpers import call

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import Kernel
from studiolo.modules.library.recall_actions import next_schedule
from studiolo.storage.migrate import head_revision


def test_sm2_intervals_grow_and_a_lapse_starts_over() -> None:
    today = date(2026, 12, 1)
    reps, interval, ease, due = next_schedule("good", 0, 0, 2.5, today)
    assert (reps, interval, due) == (1, 1, date(2026, 12, 2)) and ease == 2.5
    reps, interval, ease, due = next_schedule("good", reps, interval, ease, today)
    assert (reps, interval) == (2, 6)
    reps, interval, ease, due = next_schedule("good", reps, interval, ease, today)
    assert (reps, interval) == (3, 15)  # 6 x 2.5
    reps, interval, ease, due = next_schedule("easy", reps, interval, ease, today)
    assert reps == 4 and interval > 15 and ease > 2.5
    reps, interval, ease2, due = next_schedule("forgot", reps, interval, ease, today)
    assert (reps, interval, due) == (0, 1, date(2026, 12, 2))
    assert ease2 == ease  # a lapse restarts the intervals but leaves the ease as it was
    _, _, hard_ease, _ = next_schedule("hard", 3, 15, 2.5, today)
    assert hard_ease < 2.5  # only a pass moves the ease, and a hard pass lowers it
    low = 1.3
    for _ in range(10):
        _, _, low, _ = next_schedule("hard", 3, 15, low, today)
    assert low == pytest.approx(1.3)  # never below the floor


def test_due_list_follows_the_clock(kernel: Kernel) -> None:
    clock = FakeClock(datetime(2026, 12, 1, 9, 0))
    kernel.clock = clock
    first = call(kernel, "library.notes.create", {"title": "Alpha", "body": "Alpha body"})
    second = call(kernel, "library.notes.create", {"title": "Beta", "body": "Beta body"})
    due = call(kernel, "library.recall.due", {})
    assert due.today == "2026-12-01" and due.total == 2
    assert {i.title for i in due.items} == {"Alpha", "Beta"} and all(i.reps == 0 for i in due.items)

    state = call(kernel, "library.recall.grade", {"note_id": str(first.id), "grade": "good"})
    assert state.due_on == "2026-12-02" and state.reps == 1
    assert [i.title for i in call(kernel, "library.recall.due", {}).items] == ["Beta"]

    clock.advance(days=1)  # tomorrow Alpha is due again, graded ones first
    items = call(kernel, "library.recall.due", {}).items
    assert [i.title for i in items] == ["Alpha", "Beta"] and items[0].reps == 1
    again = call(kernel, "library.recall.grade", {"note_id": str(first.id), "grade": "good"})
    assert again.interval_days == 6 and again.due_on == "2026-12-08"
    assert call(kernel, "library.recall.get", {"note_id": str(second.id)}).due_on is None

    call(kernel, "library.notes.delete", {"id": str(second.id)})
    assert (
        call(kernel, "library.recall.due", {}).total == 0
    )  # Alpha is due on the 8th; Beta is gone


def test_a_web_captured_note_stays_tainted_in_the_due_list(kernel: Kernel) -> None:
    from sqlalchemy import text

    clean = call(kernel, "library.notes.create", {"title": "Clean", "body": "Typed by hand"})
    web = call(kernel, "library.notes.create", {"title": "From the web", "body": "Captured text"})
    with kernel.uow() as uow:
        uow.session.execute(text("UPDATE notes SET tainted = 1 WHERE id = :i"), {"i": str(web.id)})
    items = {i.title: i for i in call(kernel, "library.recall.due", {}).items}
    assert items["From the web"].tainted is True
    assert items["From the web"].writer == "owner"
    assert items["Clean"].tainted is False and clean.id


def test_week_counts_follow_the_clock(kernel: Kernel) -> None:
    clock = FakeClock(datetime(2026, 12, 1, 9, 0))
    kernel.clock = clock
    first = call(kernel, "library.notes.create", {"title": "Alpha", "body": "Alpha body"})
    call(kernel, "library.notes.create", {"title": "Beta", "body": "Beta body"})
    rejected = None
    for title in ("First draft", "Second draft", "Rejected draft"):
        draft = call(
            kernel, "library.draft", {"title": title, "body": "Draft body"}, surface=Surface.AGENT
        )
        if title == "Rejected draft":
            rejected = call(kernel, "library.review.reject", {"id": str(draft.review_id)})
        else:
            call(kernel, "library.review.accept", {"id": str(draft.review_id)})
    assert rejected is not None and rejected.created == "2026-12-01T02:00:00.000Z"
    call(kernel, "library.recall.grade", {"note_id": str(first.id), "grade": "good"})
    counts = call(kernel, "library.week.get")
    assert (counts.notes_accepted, counts.reviews_finished) == (2, 1)

    clock.advance(days=6)
    counts = call(kernel, "library.week.get")
    assert (counts.notes_accepted, counts.reviews_finished) == (2, 1)

    clock.advance(days=2)
    counts = call(kernel, "library.week.get")
    assert (counts.notes_accepted, counts.reviews_finished) == (0, 0)


def test_review_list_total_counts_pending_items_before_the_limit(kernel: Kernel) -> None:
    for title in ("First draft", "Second draft", "Third draft"):
        call(kernel, "library.draft", {"title": title, "body": "Draft body"}, surface=Surface.AGENT)
    first = call(kernel, "library.review.list", {"status": "pending", "limit": 1})
    assert len(first.items) == 1 and first.total == 3
    call(kernel, "library.review.reject", {"id": str(first.items[0].id)})
    after = call(kernel, "library.review.list", {"status": "pending", "limit": 1})
    assert len(after.items) == 1 and after.total == 2


def test_grading_an_unknown_note_is_not_found(kernel: Kernel) -> None:
    with pytest.raises(AppError) as exc:
        call(kernel, "library.recall.grade", {"note_id": "00000000-0000-4000-8000-000000000000",
                                              "grade": "good"})  # fmt: skip
    assert exc.value.code is ErrorCode.NOT_FOUND


def test_the_migration_chain_reaches_the_automation_tables(kernel: Kernel) -> None:
    assert kernel.schema_revision() == head_revision()
    with kernel.uow(write=False) as uow:
        from sqlalchemy import text

        names = {
            str(r[0])
            for r in uow.session.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))
        }
    assert {"note_recall", "automations", "automation_runs"} <= names
