"""Shared reads and write helpers of the Board module (SQL over the task tables)."""

import unicodedata
from datetime import date
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.board import (
    ChecklistItem,
    Column,
    LinkedNote,
    Priority,
    TaskComment,
    TaskDetail,
    TaskHistoryEntry,
    TaskSummary,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext
from studiolo.modules.board import order_key

REF_WIDTH = 4
_SUMMARY_SQL = (
    "SELECT t.id, t.seq, t.title, t.col, t.priority, t.due, t.owner, t.order_key, t.version, "
    "t.created, t.updated, t.deleted_at, "
    "(SELECT COUNT(*) FROM task_checklist c WHERE c.task_id = t.id AND c.done = 1), "
    "(SELECT COUNT(*) FROM task_checklist c WHERE c.task_id = t.id), "
    "(SELECT COUNT(*) FROM task_notes n WHERE n.task_id = t.id), "
    "(SELECT COUNT(*) FROM task_comments m WHERE m.task_id = t.id) "
    "FROM tasks t"
)


def plain(value: str) -> str:
    """Lowercase and strip accents (including the Vietnamese d-stroke) for forgiving search."""
    spaced = unicodedata.normalize("NFKD", value.replace("đ", "d").replace("Đ", "D"))
    return "".join(c for c in spaced if not unicodedata.combining(c)).casefold()


def ref_of(seq: int) -> str:
    """Return the short, human-facing number of a task: T-0117."""
    return f"T-{seq:0{REF_WIDTH}d}"


def author_of(caller: CallerContext) -> str:
    """`user` for people, `agent:<who>` for everything else; never read from a payload."""
    if caller.surface in (Surface.UI, Surface.CLI):
        return "user"
    return caller.actor if caller.actor.startswith("agent:") else f"agent:{caller.actor}"


def _summary(row: tuple[object, ...]) -> TaskSummary:
    return TaskSummary(
        id=UUID(str(row[0])), ref=ref_of(int(str(row[1]))), title=str(row[2]),
        column=Column(str(row[3])), priority=Priority(str(row[4])),
        due=None if row[5] is None else date.fromisoformat(str(row[5])), owner=str(row[6]),
        order_key=str(row[7]), version=int(str(row[8])), created=str(row[9]),
        updated=str(row[10]), deleted_at=None if row[11] is None else str(row[11]),
        checklist_done=int(str(row[12])), checklist_total=int(str(row[13])),
        note_count=int(str(row[14])), comment_count=int(str(row[15])),
    )  # fmt: skip


def list_summaries(session: Session, *, trashed: bool = False) -> list[TaskSummary]:
    """Every live (or, with `trashed`, every deleted) task in board order."""
    cond = "IS NOT NULL" if trashed else "IS NULL"
    order = "t.deleted_at DESC, t.id" if trashed else "t.col, t.order_key, t.id"
    rows = session.execute(text(f"{_SUMMARY_SQL} WHERE t.deleted_at {cond} ORDER BY {order}")).all()
    found = [_summary(tuple(r)) for r in rows]
    if trashed:
        return found
    rank = {c: i for i, c in enumerate(Column)}  # board order, not the alphabet of column names
    return sorted(found, key=lambda t: (rank[t.column], t.order_key, str(t.id)))


def summary(session: Session, task_id: UUID, *, allow_trashed: bool = False) -> TaskSummary:
    """One task's summary, or NOT_FOUND (a trashed task counts as missing unless allowed)."""
    row = session.execute(text(f"{_SUMMARY_SQL} WHERE t.id = :i"), {"i": str(task_id)}).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "task not found")
    found = _summary(tuple(row))
    if found.deleted_at is not None and not allow_trashed:
        raise AppError(ErrorCode.NOT_FOUND, "task not found")
    return found


def summaries_for_note(session: Session, note_id: UUID) -> list[TaskSummary]:
    """Live tasks linked to a note, in board order."""
    rows = session.execute(
        text(
            f"{_SUMMARY_SQL} WHERE t.deleted_at IS NULL AND t.id IN "
            "(SELECT task_id FROM task_notes WHERE note_id = :n)"
        ),
        {"n": str(note_id)},
    ).all()
    rank = {c: i for i, c in enumerate(Column)}
    return sorted(
        (_summary(tuple(r)) for r in rows),
        key=lambda t: (rank[t.column], t.order_key, str(t.id)),
    )


def detail(session: Session, task_id: UUID, *, allow_trashed: bool = False) -> TaskDetail:
    """Every field of a task: description, checklist, linked notes, comments and history."""
    base = summary(session, task_id, allow_trashed=allow_trashed)
    key = {"i": str(task_id)}
    description = session.execute(
        text("SELECT description FROM tasks WHERE id = :i"), key
    ).scalar_one()
    checklist = [
        ChecklistItem(id=UUID(str(r[0])), text=str(r[1]), done=bool(r[2]), order=int(str(r[3])))
        for r in session.execute(
            text("SELECT id, text, done, ord FROM task_checklist WHERE task_id = :i ORDER BY ord"),
            key,
        )
    ]
    notes = [
        LinkedNote(id=UUID(str(r[0])), title=str(r[1]), trashed=r[2] is not None)
        for r in session.execute(
            text(
                "SELECT n.id, n.title, n.deleted_at FROM task_notes l "
                "JOIN notes n ON n.id = l.note_id "
                "WHERE l.task_id = :i ORDER BY n.title COLLATE NOCASE, n.id"
            ),
            key,
        )
    ]
    comments = [
        TaskComment(id=UUID(str(r[0])), author=str(r[1]), body=str(r[2]), created=str(r[3]))
        for r in session.execute(
            text(
                "SELECT id, author, body, created FROM task_comments WHERE task_id = :i "
                "ORDER BY created, rowid"
            ),
            key,
        )
    ]
    history = [
        TaskHistoryEntry(at=str(r[0]), actor=str(r[1]), kind=str(r[2]), detail=str(r[3]))
        for r in session.execute(
            text("SELECT at, actor, kind, detail FROM task_history WHERE task_id = :i ORDER BY id"),
            key,
        )
    ]
    return TaskDetail(
        **base.model_dump(), description=str(description), checklist=checklist, notes=notes,
        comments=comments, history=history,
    )  # fmt: skip


def record(session: Session, task_id: UUID, caller: CallerContext, kind: str, detail: str) -> None:
    """Append one line to a task's history."""
    session.execute(
        text(
            "INSERT INTO task_history (task_id, at, actor, kind, detail) "
            "VALUES (:t, :a, :w, :k, :d)"
        ),
        {"t": str(task_id), "a": utc_now_iso(), "w": author_of(caller), "k": kind, "d": detail},
    )


def next_seq(session: Session) -> int:
    """Take the next task number. Numbers are never reused, even after a purge."""
    seq = int(session.execute(text("SELECT next_seq FROM board_counter WHERE id = 1")).scalar_one())
    session.execute(text("UPDATE board_counter SET next_seq = :n WHERE id = 1"), {"n": seq + 1})
    return seq


def touch(session: Session, task_id: UUID) -> None:
    """Mark a task as changed now (checklist, comment and link edits do not bump `version`)."""
    session.execute(
        text("UPDATE tasks SET updated = :u WHERE id = :i"),
        {"u": utc_now_iso(), "i": str(task_id)},
    )


def _column_rows(session: Session, column: Column, exclude: UUID | None) -> list[tuple[str, str]]:
    rows = session.execute(
        text(
            "SELECT id, order_key FROM tasks WHERE col = :c AND deleted_at IS NULL "
            "AND id IS NOT :x ORDER BY order_key, id"
        ),
        {"c": column.value, "x": None if exclude is None else str(exclude)},
    ).all()
    return [(str(r[0]), str(r[1])) for r in rows]


def already_placed(session: Session, task_id: UUID, column: Column, before_id: UUID | None) -> bool:
    """Say whether the card is in `column` right before `before_id` (or last, with none)."""
    ids = [r[0] for r in _column_rows(session, column, None)]
    if str(task_id) not in ids:
        return False
    index = ids.index(str(task_id))
    if before_id is None:
        return index == len(ids) - 1
    return index + 1 < len(ids) and ids[index + 1] == str(before_id)


def rebalance(session: Session, column: Column) -> None:
    """Re-key every live card of a column to evenly spaced short keys, keeping their order."""
    rows = _column_rows(session, column, None)
    for (task_id, _), key in zip(rows, order_key.spread(len(rows)), strict=True):
        session.execute(
            text("UPDATE tasks SET order_key = :k WHERE id = :i"), {"k": key, "i": task_id}
        )


def place(
    session: Session,
    column: Column,
    *,
    before_id: UUID | None = None,
    after_id: UUID | None = None,
    exclude: UUID | None = None,
) -> str:
    """Return the key for a card in `column`: before `before_id`, after `after_id`, else last.

    `exclude` is the card being moved (its old key must not count as a neighbour). A column whose
    keys have grown long, or hold equal neighbours, is rebalanced first.
    """
    for attempt in (1, 2):
        rows = _column_rows(session, column, exclude)
        ids = [r[0] for r in rows]
        anchor = before_id or after_id
        if anchor is None:
            lo, hi = (rows[-1][1] if rows else None), None
        else:
            if str(anchor) not in ids:
                raise AppError(ErrorCode.CONFLICT, "that card is no longer in this column")
            index = ids.index(str(anchor))
            if after_id is not None and before_id is None:
                index += 1
            lo = rows[index - 1][1] if index > 0 else None
            hi = rows[index][1] if index < len(rows) else None
        try:
            key = order_key.between(lo, hi)
        except ValueError:
            key = None
        if key is not None and len(key) <= order_key.MAX_KEY_LENGTH:
            return key
        if attempt == 2:  # a freshly spread column always has room; reaching here is a bug
            raise AppError(ErrorCode.INTERNAL, "could not order the card")
        rebalance(session, column)
    raise AssertionError("unreachable")  # pragma: no cover
