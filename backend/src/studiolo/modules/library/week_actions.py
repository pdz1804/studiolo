"""This week on Today: the five goal values, the week strip and the weekly counts."""

import re
from datetime import UTC, date, datetime, time, timedelta, tzinfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import run_store
from studiolo.contracts.board import COLUMN_LABELS, Column
from studiolo.contracts.ids import iso_utc
from studiolo.contracts.library import (
    Empty,
    WeekCountGoal,
    WeekCountsOutput,
    WeekGoals,
    WeekRatioGoal,
    WeekStripDay,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.note_props import writer_of

HUMAN = frozenset({Surface.UI, Surface.CLI})
DAYS = 7
DIGEST_SKILL = "weekly-digest"
DIGEST_CRON = "0 20 * * 0"
RECENT_DIGEST_SLOTS = 4
GOAL_LINKS_KEPT = 10
GOAL_CAPTURES_ACCEPTED_PERCENT = 70
GOAL_TASKS_LINKED_PERCENT = 40
GOAL_NOTES_BY_AGENTS_PERCENT = 20
GOAL_WEEKLY_DIGEST = 4
_DIGEST_SLOT = re.compile(r"\(slot ([^)]+)\)\s*$")
_DONE_MOVES = frozenset(
    f"{label} → {COLUMN_LABELS[Column.DONE]}"
    for column, label in COLUMN_LABELS.items()
    if column is not Column.DONE
)


def _rolling_window(today: date, zone: tzinfo) -> tuple[str, str]:
    """UTC bounds of the seven local days ending today, today included."""
    start = datetime.combine(today - timedelta(days=DAYS - 1), time.min, tzinfo=zone)
    end = datetime.combine(today + timedelta(days=1), time.min, tzinfo=zone)
    return iso_utc(start), iso_utc(end)


def _week_bounds(today: date, zone: tzinfo) -> tuple[date, date, str, str]:
    """Monday and Sunday of today's local week, plus UTC bounds of that whole week."""
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=DAYS - 1)
    start = datetime.combine(monday, time.min, tzinfo=zone)
    end = datetime.combine(sunday + timedelta(days=1), time.min, tzinfo=zone)
    return monday, sunday, iso_utc(start), iso_utc(end)


def _local_date(raw: object, zone: tzinfo) -> date | None:
    try:
        moment = datetime.fromisoformat(str(raw))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=zone)
    return moment.astimezone(zone).date()


def _links_kept(session: Session, start: str, end: str) -> int:
    count = session.execute(
        text("SELECT COUNT(*) FROM source_snapshots WHERE created >= :start AND created < :end"),
        {"start": start, "end": end},
    ).scalar_one()
    return int(count)


def _captures_accepted(session: Session, start: str, end: str) -> WeekRatioGoal:
    rows = session.execute(
        text(
            "SELECT s.status, s.dismissed_at, "
            "EXISTS(SELECT 1 FROM review_items r WHERE r.snapshot_id = s.id "
            "AND r.status = 'accepted'), "
            "EXISTS(SELECT 1 FROM review_items r WHERE r.snapshot_id = s.id "
            "AND r.status = 'rejected') "
            "FROM source_snapshots s WHERE s.created >= :start AND s.created < :end"
        ),
        {"start": start, "end": end},
    ).all()
    ended = 0
    accepted = 0
    for status, dismissed_at, has_accepted, has_rejected in rows:
        captured = bool(has_accepted)
        if captured or bool(has_rejected) or str(status) == "failed" or dismissed_at is not None:
            ended += 1
            if captured:
                accepted += 1
    return WeekRatioGoal(
        value=accepted if ended else None,
        total=ended,
        target_percent=GOAL_CAPTURES_ACCEPTED_PERCENT,
    )


def _tasks_linked(session: Session) -> WeekRatioGoal:
    total = int(
        session.execute(text("SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL")).scalar_one()
    )
    linked = int(
        session.execute(
            text(
                "SELECT COUNT(DISTINCT t.id) FROM tasks t WHERE t.deleted_at IS NULL AND "
                "EXISTS(SELECT 1 FROM task_notes l JOIN notes n ON n.id = l.note_id "
                "WHERE l.task_id = t.id AND n.deleted_at IS NULL)"
            )
        ).scalar_one()
    )
    return WeekRatioGoal(
        value=linked if total else None,
        total=total,
        target_percent=GOAL_TASKS_LINKED_PERCENT,
    )


def _notes_by_agents(session: Session, start: str, end: str) -> WeekRatioGoal:
    rows = session.execute(
        text(
            "SELECT p.author, p.import_hash FROM notes n "
            "LEFT JOIN note_props p ON p.note_id = n.id "
            "WHERE n.deleted_at IS NULL AND n.created >= :start AND n.created < :end"
        ),
        {"start": start, "end": end},
    ).all()
    outside = 0
    for author, import_hash in rows:
        writer = writer_of(None if author is None else str(author), import_hash is not None)
        if writer == "outside_agent":
            outside += 1
    total = len(rows)
    return WeekRatioGoal(
        value=outside if total else None,
        total=total,
        target_percent=GOAL_NOTES_BY_AGENTS_PERCENT,
    )


def _recent_digest_slots(now: datetime, zone: tzinfo) -> list[datetime]:
    """List the four most recent Sunday 20:00 local slots that have already arrived."""
    today = now.date()
    sunday = today - timedelta(days=(today.weekday() + 1) % DAYS)
    slot = datetime.combine(sunday, time(20, 0), tzinfo=zone)
    if slot.astimezone(UTC) > now.astimezone(UTC):
        sunday -= timedelta(days=DAYS)
    return [
        datetime.combine(sunday - timedelta(days=DAYS * offset), time(20, 0), tzinfo=zone)
        for offset in range(RECENT_DIGEST_SLOTS)
    ]


def _weekly_digest(session: Session, now: datetime, zone: tzinfo) -> WeekCountGoal:
    slots = {slot.astimezone(UTC) for slot in _recent_digest_slots(now, zone)}
    rows = session.execute(
        text(
            "SELECT r.trigger_text FROM automation_runs r "
            "JOIN automations a ON a.id = r.automation_id "
            "WHERE a.skill = :skill AND r.status = 'succeeded'"
        ),
        {"skill": DIGEST_SKILL},
    ).all()
    matched: set[datetime] = set()
    for (trigger,) in rows:
        found = _DIGEST_SLOT.search(str(trigger))
        if found is None:
            continue
        try:
            slot = datetime.fromisoformat(found.group(1))
        except ValueError:
            continue
        if slot.tzinfo is None:
            slot = slot.replace(tzinfo=zone)
        instant = slot.astimezone(UTC)
        if instant in slots:
            matched.add(instant)
    return WeekCountGoal(value=len(matched), target=GOAL_WEEKLY_DIGEST)


def _digest_enabled(session: Session) -> bool:
    row = session.execute(
        text(
            "SELECT 1 FROM automations WHERE skill = :skill AND kind = 'cron' AND cron = :cron "
            "AND enabled = 1 AND deleted_at IS NULL LIMIT 1"
        ),
        {"skill": DIGEST_SKILL, "cron": DIGEST_CRON},
    ).first()
    return row is not None


def _day_counts(
    session: Session, sql: str, params: dict[str, str], zone: tzinfo
) -> dict[date, int]:
    counts: dict[date, int] = {}
    for (raw,) in session.execute(text(sql), params).all():
        day = _local_date(raw, zone)
        if day is not None:
            counts[day] = counts.get(day, 0) + 1
    return counts


def _moved_to_done(kind: object, detail: object) -> bool:
    if kind == "moved":
        return str(detail) in _DONE_MOVES
    if kind == "updated":
        return any(
            part.startswith("moved ") and part[len("moved ") :] in _DONE_MOVES
            for part in str(detail).split("; ")
        )
    return False


def _tasks_done_by_day(
    session: Session, start: str, end: str, zone: tzinfo
) -> dict[date, set[str]]:
    done: dict[date, set[str]] = {}
    rows = session.execute(
        text(
            "SELECT task_id, at, kind, detail FROM task_history "
            "WHERE at >= :start AND at < :end AND kind IN ('moved', 'updated') "
            "AND detail LIKE :done"
        ),
        {"start": start, "end": end, "done": "%→ Done%"},
    ).all()
    for task_id, raw, kind, detail in rows:
        if not _moved_to_done(kind, detail):
            continue
        day = _local_date(raw, zone)
        if day is not None:
            done.setdefault(day, set()).add(str(task_id))
    return done


def _week_strip(session: Session, today: date, zone: tzinfo) -> list[WeekStripDay]:
    monday, sunday, start, end = _week_bounds(today, zone)
    params = {"start": start, "end": end}
    links = _day_counts(
        session,
        "SELECT created FROM source_snapshots WHERE created >= :start AND created < :end",
        params,
        zone,
    )
    recalls = _day_counts(
        session,
        "SELECT created_at FROM events WHERE topic = 'recall.graded' "
        "AND created_at >= :start AND created_at < :end",
        params,
        zone,
    )
    done = _tasks_done_by_day(session, start, end, zone)
    drafts = int(
        session.execute(
            text("SELECT COUNT(*) FROM review_items WHERE status = 'pending'")
        ).scalar_one()
    )
    overdue = int(
        session.execute(
            text(
                "SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL AND col <> 'done' "
                "AND due IS NOT NULL AND due < :today"
            ),
            {"today": today.isoformat()},
        ).scalar_one()
    )
    digest_on = _digest_enabled(session)
    slot = (
        datetime.combine(sunday, time(20, 0), tzinfo=zone).isoformat(timespec="seconds")
        if digest_on
        else None
    )
    days: list[WeekStripDay] = []
    for offset in range(DAYS):
        day = monday + timedelta(days=offset)
        future = day > today
        is_today = day == today
        days.append(
            WeekStripDay(
                date=day.isoformat(),
                links_kept=None if future else links.get(day, 0),
                recalls=None if future else recalls.get(day, 0),
                tasks_done=None if future else len(done.get(day, set())),
                drafts_waiting=drafts if is_today else None,
                overdue_tasks=overdue if is_today else None,
                digest_slot=slot if day == sunday else None,
            )
        )
    return days


def register(registry: ActionRegistry) -> None:
    """Register the week action."""

    @registry.action(
        name="library.week.get", input=Empty, output=WeekCountsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def week_get(ctx: ActionContext, _: Empty) -> WeekCountsOutput:
        """Report the weekly goals, the week strip and the seven-day counts."""
        now = run_store.local_now(ctx.kernel)
        zone = now.tzinfo or UTC
        today = now.date()
        until = iso_utc(now)
        since = iso_utc(now - timedelta(days=DAYS))
        accepted = ctx.session.execute(
            text(
                "SELECT COUNT(*) FROM review_items WHERE status = 'accepted' "
                "AND decided_at >= :since AND decided_at <= :until"
            ),
            {"since": since, "until": until},
        ).scalar_one()
        finished = ctx.session.execute(
            text(
                "SELECT COUNT(*) FROM events WHERE topic = 'recall.graded' "
                "AND created_at >= :since AND created_at <= :until"
            ),
            {"since": since, "until": until},
        ).scalar_one()
        window_start, window_end = _rolling_window(today, zone)
        links = _links_kept(ctx.session, window_start, window_end)
        goals = WeekGoals(
            links_kept=WeekCountGoal(value=links, target=GOAL_LINKS_KEPT),
            captures_accepted=_captures_accepted(ctx.session, window_start, window_end),
            tasks_linked=_tasks_linked(ctx.session),
            notes_by_agents=_notes_by_agents(ctx.session, window_start, window_end),
            weekly_digest=_weekly_digest(ctx.session, now, zone),
        )
        return WeekCountsOutput(
            notes_accepted=int(accepted),
            reviews_finished=int(finished),
            goals=goals,
            week_strip=_week_strip(ctx.session, today, zone),
        )
