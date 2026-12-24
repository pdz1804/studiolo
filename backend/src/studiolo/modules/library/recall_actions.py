"""Spaced review: `library.recall.due` (agents may read it), `.get` and `.grade` (owner only).

The schedule is a simple SM-2: a grade maps to a quality, the interval grows (1 day, 6 days, then
interval x ease) and a lapse starts over (the ease is kept). Dates come from the kernel clock, so
tests use a fake one.
Only the owner grades: an agent cannot know how well the owner remembered a note.
"""

import json
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.recall import (
    Grade,
    RecallDueInput,
    RecallDueOutput,
    RecallGradeInput,
    RecallItem,
    RecallNoteInput,
    RecallPreview,
    RecallState,
)
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.note_props import normalize_questions, writer_of

HUMAN = frozenset({Surface.UI, Surface.CLI})
READERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
GRADES: tuple[Grade, ...] = ("forgot", "hard", "good", "easy")
QUALITY: dict[Grade, int] = {"forgot": 1, "hard": 3, "good": 4, "easy": 5}
START_EASE = 2.5
MIN_EASE = 1.3


def next_schedule(
    grade: Grade, reps: int, interval: int, ease: float, today: date
) -> tuple[int, int, float, date]:
    """SM-2 step: returns (reps, interval_days, ease, due_on) after one grade."""
    quality = QUALITY[grade]
    if quality < 3:  # a lapse restarts the intervals; as in SM-2 the ease is left alone
        reps, interval = 0, 1
    else:
        ease = max(MIN_EASE, ease + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
        reps += 1
        interval = 1 if reps == 1 else 6 if reps == 2 else max(1, round(interval * ease))
    return reps, interval, ease, today + timedelta(days=interval)


def _questions(raw: object, title: str) -> list[str]:
    """Return a note's stored questions, or its title when it has none."""
    if raw is not None:
        try:
            loaded: object = json.loads(str(raw))
        except json.JSONDecodeError:
            loaded = None
        if isinstance(loaded, list):
            questions = normalize_questions(loaded)  # type: ignore[reportUnknownArgumentType]
            if questions:
                return questions
    return [title]


def _previews(reps: int, interval: int, ease: float, today: date) -> list[RecallPreview]:
    """Compute each grade's next date and interval from the note's current schedule."""
    previews: list[RecallPreview] = []
    for grade in GRADES:
        _, days, _, due = next_schedule(grade, reps, interval, ease, today)
        previews.append(RecallPreview(grade=grade, due_on=due.isoformat(), interval_days=days))
    return previews


def _live_note(session: Session, note_id: UUID) -> str:
    row = session.execute(
        text(
            "SELECT title FROM notes WHERE id = :i AND deleted_at IS NULL AND status = 'accepted'"
        ),
        {"i": str(note_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "note not found")
    return str(row[0])


def _state(session: Session, note_id: UUID) -> RecallState:
    row = session.execute(
        text("SELECT due_on, interval_days, reps, ease FROM note_recall WHERE note_id = :i"),
        {"i": str(note_id)},
    ).first()
    if row is None:
        return RecallState(note_id=note_id, due_on=None, interval_days=None, reps=0, ease=None)
    return RecallState(
        note_id=note_id, due_on=str(row[0]), interval_days=int(row[1]), reps=int(row[2]),
        ease=float(row[3]),
    )  # fmt: skip


def register(registry: ActionRegistry) -> None:
    """Register the review-schedule actions."""

    @registry.action(
        name="library.recall.due", input=RecallDueInput, output=RecallDueOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def due(ctx: ActionContext, data: RecallDueInput) -> RecallDueOutput:
        """List accepted notes due for review today with their questions and grade previews."""
        now = ctx.kernel.clock()
        day = now.date()
        today = day.isoformat()
        base = (
            "FROM notes n LEFT JOIN note_recall r ON r.note_id = n.id "
            "LEFT JOIN note_props p ON p.note_id = n.id "
            "LEFT JOIN chunks c ON c.note_id = n.id AND c.ord = 0 "
            "WHERE n.deleted_at IS NULL AND n.status = 'accepted' "
            "AND (r.note_id IS NULL OR r.due_on <= :today)"
        )
        total = int(
            ctx.session.execute(text(f"SELECT COUNT(*) {base}"), {"today": today}).scalar_one()
        )
        rows = ctx.session.execute(
            text(
                "SELECT n.id, n.title, COALESCE(r.due_on, :today), COALESCE(r.reps, 0), "
                "COALESCE(substr(c.text, 1, 160), ''), n.tainted, p.author, p.import_hash, "
                f"p.questions_json, COALESCE(r.interval_days, 0), COALESCE(r.ease, :ease) {base} "
                "ORDER BY (r.note_id IS NULL), COALESCE(r.due_on, n.created), n.id LIMIT :n"
            ),
            {"today": today, "n": data.limit, "ease": START_EASE},
        ).all()
        items = [
            RecallItem(
                note_id=UUID(str(r[0])), title=str(r[1]), due_on=str(r[2]), reps=int(r[3]),
                snippet=str(r[4]), tainted=bool(r[5]),
                writer=writer_of(
                    None if r[6] is None else str(r[6]), r[7] is not None
                ),
                questions=_questions(r[8], str(r[1])),
                previews=_previews(int(r[3]), int(r[9]), float(r[10]), day),
            )
            for r in rows
        ]  # fmt: skip
        return RecallDueOutput(today=today, items=items, total=total)

    @registry.action(
        name="library.recall.get", input=RecallNoteInput, output=RecallState,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get(ctx: ActionContext, data: RecallNoteInput) -> RecallState:
        """Show when a note is next due for review."""
        _live_note(ctx.session, data.note_id)
        return _state(ctx.session, data.note_id)

    @registry.action(
        name="library.recall.grade", input=RecallGradeInput, output=RecallState,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def grade(ctx: ActionContext, data: RecallGradeInput) -> RecallState:
        """Record how well a note was remembered and schedule its next review."""
        _live_note(ctx.session, data.note_id)
        now = ctx.kernel.clock()
        before = _state(ctx.session, data.note_id)
        reps, interval, ease, due_on = next_schedule(
            data.grade, before.reps, before.interval_days or 0, before.ease or START_EASE,
            now.date(),
        )  # fmt: skip
        ctx.session.execute(
            text(
                "INSERT INTO note_recall (note_id, ease, interval_days, reps, due_on, "
                "last_reviewed) VALUES (:i, :e, :d, :r, :o, :l) ON CONFLICT(note_id) DO UPDATE SET "
                "ease = :e, interval_days = :d, reps = :r, due_on = :o, last_reviewed = :l"
            ),
            {"i": str(data.note_id), "e": ease, "d": interval, "r": reps, "o": due_on.isoformat(),
             "l": now.isoformat()},
        )  # fmt: skip
        ctx.emit("recall.graded", {"note_id": str(data.note_id), "due_on": due_on.isoformat()})
        return _state(ctx.session, data.note_id)
