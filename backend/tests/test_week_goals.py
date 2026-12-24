"""Weekly goals and week strip on a fake local clock."""

from datetime import UTC, datetime

from sqlalchemy import text
from tests.fake_clock import SAIGON, FakeClock
from tests.lib_helpers import call

from studiolo.contracts.ids import new_id
from studiolo.kernel import Kernel


def _local(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> datetime:
    """A local time in the test's +07:00 zone."""
    return datetime(year, month, day, hour, minute, tzinfo=SAIGON)


def _utc_iso(moment: datetime) -> str:
    """Store a moment the way notes, snapshots and events store it."""
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _snapshot(
    kernel: Kernel,
    *,
    created: datetime,
    status: str = "fetched",
    dismissed_at: datetime | None = None,
) -> str:
    """Insert one captured page with an explicit submission time."""
    snapshot_id = str(new_id())
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO source_snapshots "
                "(id, url, status, untrusted, created, dismissed_at) "
                "VALUES (:i, :u, :s, 1, :c, :d)"
            ),
            {
                "i": snapshot_id,
                "u": f"https://example.test/{snapshot_id}",
                "s": status,
                "c": _utc_iso(created),
                "d": None if dismissed_at is None else _utc_iso(dismissed_at),
            },
        )
    return snapshot_id


def _draft(
    kernel: Kernel,
    *,
    created: datetime,
    status: str = "pending",
    snapshot_id: str | None = None,
    decided_at: datetime | None = None,
) -> str:
    """Insert one review item with an explicit status and decision time."""
    review_id = str(new_id())
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO review_items "
                "(id, status, title, body, tags_json, source_url, snapshot_id, run_id, author, "
                "tainted, created, decided_at, note_id, questions_json) "
                "VALUES (:i, :s, 'Draft', 'Body', '[]', NULL, :snap, NULL, 'agent:run', "
                "0, :c, :d, NULL, NULL)"
            ),
            {
                "i": review_id,
                "s": status,
                "snap": snapshot_id,
                "c": _utc_iso(created),
                "d": None if decided_at is None else _utc_iso(decided_at),
            },
        )
    return review_id


def _note(
    kernel: Kernel,
    *,
    created: datetime,
    author: str | None = "user",
    import_hash: str | None = None,
    deleted_at: datetime | None = None,
) -> str:
    """Insert one indexed note with its stored writer properties and no vault file."""
    note_id = str(new_id())
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
                "updated, deleted_at) VALUES (:i, :p, 'Note', 'accepted', 0, 'h', :c, :c, :d)"
            ),
            {
                "i": note_id,
                "p": f"notes/{note_id}.md",
                "c": _utc_iso(created),
                "d": None if deleted_at is None else _utc_iso(deleted_at),
            },
        )
        if author is not None or import_hash is not None:
            uow.session.execute(
                text("INSERT INTO note_props (note_id, author, import_hash) VALUES (:i, :a, :h)"),
                {"i": note_id, "a": author, "h": import_hash},
            )
    return note_id


def _event(kernel: Kernel, *, topic: str, created: datetime) -> None:
    """Insert one relayed event with an explicit time."""
    with kernel.uow() as uow:
        uow.session.execute(
            text("INSERT INTO events (topic, payload, created_at) VALUES (:t, '{}', :c)"),
            {"t": topic, "c": _utc_iso(created)},
        )


def _history(
    kernel: Kernel, task_id: str, *, at: datetime, detail: str, kind: str = "moved"
) -> None:
    """Append one task-history line with an explicit time."""
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO task_history (task_id, at, actor, kind, detail) "
                "VALUES (:t, :a, 'user', :k, :d)"
            ),
            {"t": task_id, "a": _utc_iso(at), "k": kind, "d": detail},
        )


def _run(
    kernel: Kernel,
    automation_id: str,
    *,
    trigger_text: str,
    status: str = "succeeded",
    created_at: str,
) -> None:
    """Insert one automation attempt with an explicit trigger and time."""
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO automation_runs "
                "(id, automation_id, trigger_text, status, attempt, created_at, causation) "
                "VALUES (:i, :a, :t, :s, 1, :c, '[]')"
            ),
            {
                "i": str(new_id()),
                "a": automation_id,
                "t": trigger_text,
                "s": status,
                "c": created_at,
            },
        )


def _save_digest(kernel: Kernel) -> str:
    """Create the weekly digest automation and return its id."""
    saved = call(
        kernel,
        "automations.save",
        {
            "name": "Weekly digest",
            "kind": "cron",
            "cron": "0 20 * * 0",
            "agent_id": "digest-clerk",
            "skill": "weekly-digest",
        },
    )
    return str(saved.id)


def test_empty_week_reads_unknown_never_a_made_up_zero(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 23, 9))
    out = call(kernel, "library.week.get")
    assert (out.notes_accepted, out.reviews_finished) == (0, 0)

    goals = out.goals
    assert (goals.links_kept.value, goals.links_kept.target) == (0, 10)
    for ratio, target in (
        (goals.captures_accepted, 70),
        (goals.tasks_linked, 40),
        (goals.notes_by_agents, 20),
    ):
        assert ratio.value is None and ratio.total == 0 and ratio.target_percent == target
    assert (goals.weekly_digest.value, goals.weekly_digest.target) == (0, 4)

    days = {day.date: day for day in out.week_strip}
    assert list(days) == [
        "2026-12-21",
        "2026-12-22",
        "2026-12-23",
        "2026-12-24",
        "2026-12-25",
        "2026-12-26",
        "2026-12-27",
    ]
    for day in ("2026-12-21", "2026-12-22", "2026-12-23"):
        row = days[day]
        assert (row.links_kept, row.recalls, row.tasks_done) == (0, 0, 0)
        assert row.digest_slot is None
    for day in ("2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"):
        row = days[day]
        assert (row.links_kept, row.recalls, row.tasks_done) == (None, None, None)
        assert row.digest_slot is None
    for day, row in days.items():
        assert row.drafts_waiting == (0 if day == "2026-12-23" else None)
        assert row.overdue_tasks == (0 if day == "2026-12-23" else None)


def test_capture_goal_counts_only_ended_submissions_inside_the_window(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 24, 9))

    old = _snapshot(kernel, created=_local(2026, 12, 17, 23, 59))
    _draft(
        kernel,
        snapshot_id=old,
        status="accepted",
        created=_local(2026, 12, 17, 23, 59),
        decided_at=_local(2026, 12, 18, 0, 5),
    )
    accepted = _snapshot(kernel, created=_local(2026, 12, 18, 0, 0))
    _draft(
        kernel,
        snapshot_id=accepted,
        status="accepted",
        created=_local(2026, 12, 18, 0, 5),
        decided_at=_local(2026, 12, 18, 0, 6),
    )
    rejected = _snapshot(kernel, created=_local(2026, 12, 19, 10))
    _draft(
        kernel,
        snapshot_id=rejected,
        status="rejected",
        created=_local(2026, 12, 19, 10),
        decided_at=_local(2026, 12, 19, 11),
    )
    _snapshot(kernel, created=_local(2026, 12, 20, 10), status="failed")
    _snapshot(
        kernel,
        created=_local(2026, 12, 20, 11),
        status="failed",
        dismissed_at=_local(2026, 12, 20, 12),
    )
    pending = _snapshot(kernel, created=_local(2026, 12, 21, 10))
    _draft(kernel, snapshot_id=pending, created=_local(2026, 12, 21, 10))
    _snapshot(kernel, created=_local(2026, 12, 22, 10), status="queued")
    _snapshot(kernel, created=_local(2026, 12, 23, 10), status="fetched")

    goals = call(kernel, "library.week.get").goals
    assert (goals.links_kept.value, goals.links_kept.target) == (7, 10)
    assert goals.captures_accepted.value == 1
    assert goals.captures_accepted.total == 4
    assert goals.captures_accepted.target_percent == 70


def test_tasks_linked_counts_live_tasks_with_a_live_linked_note(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 24, 9))
    live = call(kernel, "library.notes.create", {"title": "Live note", "body": "Body"})
    gone = call(kernel, "library.notes.create", {"title": "Gone note", "body": "Body"})
    linked = call(kernel, "board.tasks.create", {"title": "Linked", "note_ids": [str(live.id)]})
    second = call(kernel, "board.tasks.create", {"title": "Gone link", "note_ids": [str(gone.id)]})
    call(kernel, "library.notes.delete", {"id": str(gone.id)})
    call(kernel, "board.tasks.create", {"title": "Unlinked"})
    removed = call(kernel, "board.tasks.create", {"title": "Removed", "note_ids": [str(live.id)]})
    call(kernel, "board.tasks.delete", {"id": str(removed.id)})
    assert linked.id and second.id

    goal = call(kernel, "library.week.get").goals.tasks_linked
    assert (goal.value, goal.total, goal.target_percent) == (1, 3, 40)


def test_notes_by_agents_counts_only_outside_agent_writers(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 24, 9))
    _note(kernel, created=_local(2026, 12, 18, 0, 0), author="user")
    _note(kernel, created=_local(2026, 12, 20, 9), author="agent:run-1")
    _note(kernel, created=_local(2026, 12, 21, 9), author="mcp")
    _note(kernel, created=_local(2026, 12, 22, 9), author="cli-agent")
    _note(kernel, created=_local(2026, 12, 23, 9), author="user", import_hash="abc")
    _note(kernel, created=_local(2026, 12, 24, 8), author="someone")
    _note(
        kernel,
        created=_local(2026, 12, 24, 8),
        author="mcp",
        deleted_at=_local(2026, 12, 24, 8, 30),
    )
    _note(kernel, created=_local(2026, 12, 17, 23, 59), author="mcp")

    goal = call(kernel, "library.week.get").goals.notes_by_agents
    assert (goal.value, goal.total, goal.target_percent) == (2, 6, 20)


def test_weekly_digest_counts_successful_runs_on_the_four_latest_slots(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 24, 9))
    auto_id = _save_digest(kernel)
    for slot, status in (
        ("2026-12-20T20:00:00+07:00", "succeeded"),
        ("2026-12-13T20:00:00+07:00", "succeeded"),
        ("2026-12-13T20:00:00+07:00", "succeeded"),
        ("2026-12-06T20:00:00+07:00", "failed"),
        ("2026-11-22T20:00:00+07:00", "failed"),
    ):
        _run(
            kernel,
            auto_id,
            trigger_text=f"schedule 0 20 * * 0 (slot {slot})",
            status=status,
            created_at=slot,
        )
    _run(
        kernel,
        auto_id,
        trigger_text="run now",
        created_at="2026-12-24T09:00:00+07:00",
    )
    goal = call(kernel, "library.week.get").goals.weekly_digest
    assert (goal.value, goal.target) == (2, 4)

    # At Sunday 19:00 the 20:00 slot has not arrived yet, so it is not one of the four.
    kernel.clock = FakeClock(_local(2026, 12, 20, 19))
    goal = call(kernel, "library.week.get").goals.weekly_digest
    assert (goal.value, goal.target) == (1, 4)  # only Dec 13; Nov 22 is the oldest of four

    kernel.clock = FakeClock(_local(2026, 12, 20, 20))
    goal = call(kernel, "library.week.get").goals.weekly_digest
    assert (goal.value, goal.target) == (2, 4)  # Dec 20 and Dec 13; Nov 22 fell out


def test_week_strip_fills_records_and_nulls_the_rest(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 24, 9))
    auto_id = _save_digest(kernel)

    _snapshot(kernel, created=_local(2026, 12, 21, 10), status="failed")
    _snapshot(kernel, created=_local(2026, 12, 21, 11))
    _event(kernel, topic="recall.graded", created=_local(2026, 12, 21, 12))
    _event(kernel, topic="recall.graded", created=_local(2026, 12, 21, 13))
    _event(kernel, topic="review.accepted", created=_local(2026, 12, 21, 14))
    monday = call(kernel, "board.tasks.create", {"title": "Monday one"})
    monday_two = call(kernel, "board.tasks.create", {"title": "Monday two"})
    monday_three = call(kernel, "board.tasks.create", {"title": "Monday three"})
    _history(kernel, str(monday.id), at=_local(2026, 12, 21, 15), detail="To do → Done")
    _history(kernel, str(monday.id), at=_local(2026, 12, 21, 16), detail="To do → Done")
    _history(
        kernel,
        str(monday_two.id),
        at=_local(2026, 12, 21, 17),
        detail="title changed; moved Doing → Done",
        kind="updated",
    )
    _history(kernel, str(monday_three.id), at=_local(2026, 12, 21, 18), detail="Done → To do")
    _history(
        kernel,
        str(monday_three.id),
        at=_local(2026, 12, 22, 10),
        detail="Read To do → Done",
        kind="linked",
    )
    _history(
        kernel,
        str(monday_three.id),
        at=_local(2026, 12, 22, 11),
        detail="added: Move cards → Done",
        kind="checklist",
    )
    _history(
        kernel,
        str(monday_three.id),
        at=_local(2026, 12, 22, 12),
        detail="owner: me → Done",
        kind="updated",
    )

    _snapshot(kernel, created=_local(2026, 12, 24, 8))
    _event(kernel, topic="recall.graded", created=_local(2026, 12, 24, 8, 30))
    _history(kernel, str(monday.id), at=_local(2026, 12, 24, 7), detail="To do → Done")
    _draft(kernel, created=_local(2026, 12, 24, 7))
    _draft(kernel, created=_local(2026, 12, 24, 8))
    _draft(
        kernel,
        created=_local(2026, 12, 24, 6),
        status="rejected",
        decided_at=_local(2026, 12, 24, 6, 30),
    )
    overdue = call(
        kernel, "board.tasks.create", {"title": "Overdue", "due": "2026-12-23", "column": "todo"}
    )
    call(
        kernel,
        "board.tasks.create",
        {"title": "Done late", "due": "2026-12-23", "column": "done"},
    )
    removed = call(kernel, "board.tasks.create", {"title": "Removed late", "due": "2026-12-23"})
    call(kernel, "board.tasks.delete", {"id": str(removed.id)})
    call(kernel, "board.tasks.create", {"title": "Due today", "due": "2026-12-24"})
    call(kernel, "board.tasks.create", {"title": "Due later", "due": "2026-12-25"})
    call(kernel, "board.tasks.create", {"title": "No due date"})
    assert overdue.id and auto_id

    days = {day.date: day for day in call(kernel, "library.week.get").week_strip}

    monday_row = days["2026-12-21"]
    assert (monday_row.links_kept, monday_row.recalls, monday_row.tasks_done) == (2, 2, 2)
    assert monday_row.drafts_waiting is None and monday_row.overdue_tasks is None
    assert monday_row.digest_slot is None

    tuesday = days["2026-12-22"]
    assert (tuesday.links_kept, tuesday.recalls, tuesday.tasks_done) == (0, 0, 0)
    assert tuesday.drafts_waiting is None and tuesday.overdue_tasks is None
    assert tuesday.digest_slot is None

    today = days["2026-12-24"]
    assert (today.links_kept, today.recalls, today.tasks_done) == (1, 1, 1)
    assert today.drafts_waiting == 2 and today.overdue_tasks == 1
    assert today.digest_slot is None

    friday = days["2026-12-25"]
    assert (friday.links_kept, friday.recalls, friday.tasks_done) == (None, None, None)
    assert friday.drafts_waiting is None and friday.overdue_tasks is None
    assert friday.digest_slot is None

    sunday = days["2026-12-27"]
    assert (sunday.links_kept, sunday.recalls, sunday.tasks_done) == (None, None, None)
    assert sunday.drafts_waiting is None and sunday.overdue_tasks is None
    assert sunday.digest_slot == "2026-12-27T20:00:00+07:00"

    call(kernel, "automations.set_enabled", {"id": auto_id, "enabled": False})
    off = {day.date: day for day in call(kernel, "library.week.get").week_strip}
    assert off["2026-12-27"].digest_slot is None
