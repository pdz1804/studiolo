"""What a held Board write would change, read against the board as it is when the card is drawn."""

from collections.abc import Callable
from datetime import date
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import text

from studiolo.contracts.approvals import ApprovalPreview, FieldChange
from studiolo.contracts.board import (
    COLUMN_LABELS,
    Column,
    CommentAddInput,
    TaskCreateInput,
    TaskDetail,
    TaskMoveInput,
    TaskUpdateInput,
)
from studiolo.contracts.errors import AppError
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.kernel.change_preview import word_diff
from studiolo.modules.board import store
from studiolo.storage import note_index

MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
NONE = "none"
NOTE_GONE = "A note it should link to is gone or in the Trash, so the request cannot be applied."
GONE = "This task no longer exists, so the request cannot be applied."
CHANGED = (
    "This task changed after the agent asked. Its fields below are as they are now, so approving "
    "would not do what was asked."
)


def uuid_of(value: object) -> UUID | None:
    """Read an id out of stored input, or None when it is not one."""
    try:
        return UUID(str(value))
    except ValueError:
        return None


def column_of(value: object) -> Column | None:
    """Read a column out of stored input, or None when it is not one."""
    try:
        return Column(str(value))
    except ValueError:
        return None


def ref_of(ctx: ActionContext, task_id: UUID | None) -> str:
    """Return the T-0001 label of the task a proposal points at, or a word if it is gone."""
    if task_id is None:
        return "a task"
    row = ctx.session.execute(
        text("SELECT seq FROM tasks WHERE id = :i"), {"i": str(task_id)}
    ).scalar()
    return "a missing task" if row is None else store.ref_of(int(row))


def day(value: date | None) -> str:
    """Write a date the way the board does: 14 Dec 2026."""
    return NONE if value is None else f"{value.day} {MONTHS[value.month - 1]} {value.year}"


def changes_in_words(edit: dict[str, object]) -> str:
    """Say in words what an update would change, so the owner knows what they approve."""
    parts: list[str] = []
    if "title" in edit and edit["title"] is not None:
        parts.append(f"rename it to “{edit['title']}”")
    if "due" in edit:
        try:
            due = date.fromisoformat(str(edit["due"]))
        except ValueError:
            parts.append("clear the due date")
        else:
            parts.append(f"set the due date to {day(due)}")
    if (priority := edit.get("priority")) is not None:
        parts.append(f"make it a {str(priority).capitalize()}")
    if (column := column_of(edit.get("column"))) is not None:
        parts.append(f"move it to {COLUMN_LABELS[column]}")
    if (owner := edit.get("owner")) is not None:
        # The update trims the owner, so only spaces means no owner.
        name = str(owner).strip()
        parts.append(f"give it to {name}" if name else "take its owner off")
    if edit.get("description") is not None:
        parts.append("edit its description")
    return ", ".join(parts) or "save it unchanged"


def summary_of(ctx: ActionContext, action: str, held: dict[str, object]) -> str:
    """One plain line for a held Board request: "move T-0004 to Doing"."""
    task_id = uuid_of(held.get("id"))
    column = column_of(held.get("column"))
    if column is None and action == "board.tasks.create":
        column = Column.INBOX  # held input keeps only what was set; a new task starts in Inbox
    ref = ref_of(ctx, task_id)
    where = "" if column is None else f" to {COLUMN_LABELS[column]}"
    verbs = {
        "board.tasks.move": f"move {ref}{where}",
        "board.tasks.create": f"add “{held.get('title', 'a task')}”"
        f"{'' if column is None else f' in {COLUMN_LABELS[column]}'}",
        "board.comments.add": f"comment on {ref}",
        "board.tasks.update": f"change {ref}: {changes_in_words(held)}",
    }
    return verbs.get(action, f"{action.removeprefix('board.')} {ref}")


def _live(ctx: ActionContext, task_id: UUID) -> TaskDetail | None:
    """Return the task as it is now, or None when it is gone or in the Trash."""
    try:
        return store.detail(ctx.session, task_id)
    except AppError:
        return None


def _field(key: str, label: str, before: str | None, after: str | None) -> FieldChange:
    return FieldChange(key=key, label=label, before=before, after=after)


def _text_field(key: str, label: str, before: str, after: str) -> FieldChange:
    # The diff carries every changed character, so the two whole texts are not sent beside it.
    diff = word_diff(before, after)
    return FieldChange(key=key, label=label, diff=diff.pieces, pinpointed=diff.pinpointed)


def _name(task: TaskDetail) -> str:
    return f"{task.ref} {task.title}"


def _gone(kind: str, summary: str, pending: bool) -> ApprovalPreview:
    # kind is one of the preview kinds; a decided request being gone is no news.
    return ApprovalPreview.model_validate(
        {
            "kind": kind, "summary": summary, "stale": pending,
            "stale_reason": GONE if pending else None, "can_apply": not pending,
        }
    )  # fmt: skip


def _update_fields(current: TaskDetail, data: TaskUpdateInput) -> list[FieldChange]:
    given = data.model_fields_set
    fields: list[FieldChange] = []
    if data.title is not None and data.title.strip() != current.title:
        fields.append(_field("title", "Title", current.title, data.title.strip()))
    if data.description is not None and data.description != current.description:
        fields.append(
            _text_field("description", "Description", current.description, data.description)
        )
    if data.priority is not None and data.priority is not current.priority:
        fields.append(
            _field("priority", "Priority", current.priority.value.capitalize(),
                   data.priority.value.capitalize())
        )  # fmt: skip
    if "due" in given and data.due != current.due:
        fields.append(_field("due", "Due date", day(current.due), day(data.due)))
    if data.owner is not None and data.owner.strip() != current.owner:
        fields.append(_field("owner", "Owner", current.owner or NONE, data.owner.strip() or NONE))
    if data.column is not None and data.column is not current.column:
        fields.append(
            _field("column", "Column", COLUMN_LABELS[current.column], COLUMN_LABELS[data.column])
        )
    return fields


def _preview_update(
    ctx: ActionContext, data: TaskUpdateInput, summary: str, pending: bool
) -> ApprovalPreview:
    current = _live(ctx, data.id)
    if current is None:
        return _gone("update", summary, pending)
    stale = pending and current.version != data.expected_version
    return ApprovalPreview(
        kind="update", summary=summary, target=_name(current),
        fields=_update_fields(current, data) if pending else [],
        stale=stale, stale_reason=CHANGED if stale else None, can_apply=not stale,
    )  # fmt: skip


def _preview_move(
    ctx: ActionContext, data: TaskMoveInput, summary: str, pending: bool
) -> ApprovalPreview:
    current = _live(ctx, data.id)
    if current is None:
        return _gone("move", summary, pending)
    fields: list[FieldChange] = []
    stale_reason: str | None = None
    if not pending or data.before_id == data.id:
        pass  # decided, or dropped onto itself (the gate leaves the card as it is): no change
    else:
        if data.column is not current.column:
            fields.append(
                _field(
                    "column", "Column", COLUMN_LABELS[current.column], COLUMN_LABELS[data.column]
                )
            )
        where = "At the end of the column"
        if data.before_id is not None:
            anchor = _live(ctx, data.before_id)
            if anchor is None or anchor.column is not data.column:
                stale_reason = "The card it should go before is no longer in that column."
            else:
                where = f"Before {_name(anchor)}"
        fields.append(_field("position", "Place", None, where))
    stale = pending and stale_reason is not None
    return ApprovalPreview(
        kind="move", summary=summary, target=_name(current), fields=fields,
        stale=stale, stale_reason=stale_reason if stale else None, can_apply=not stale,
    )  # fmt: skip


def _preview_create(
    ctx: ActionContext, data: TaskCreateInput, summary: str, pending: bool
) -> ApprovalPreview:
    if not pending:
        return ApprovalPreview(kind="create", summary=summary, target="A new task")
    fields = [
        _field("title", "Title", None, data.title),
        _field("column", "Column", None, COLUMN_LABELS[data.column]),
        _field("priority", "Priority", None, data.priority.value.capitalize()),
    ]
    if data.due is not None:
        fields.append(_field("due", "Due date", None, day(data.due)))
    if data.owner.strip():
        fields.append(_field("owner", "Owner", None, data.owner.strip()))
    if data.description:
        fields.append(_field("description", "Description", None, data.description))
    lines = [line.strip() for line in data.checklist if line.strip()]
    if lines:
        fields.append(_field("checklist", "Checklist", None, "\n".join(lines)))
    titles: list[str] = []
    missing = False
    for note_id in dict.fromkeys(data.note_ids):
        note = note_index.get_by_id(ctx.session, note_id)
        if note is None or note.deleted_at is not None:
            missing = True  # linking it would be refused as not found
        else:
            titles.append(note.title)
    if titles:
        fields.append(_field("notes", "Notes", None, "\n".join(titles)))
    return ApprovalPreview(
        kind="create", summary=summary, target="A new task", fields=fields,
        stale=missing, stale_reason=NOTE_GONE if missing else None, can_apply=not missing,
    )  # fmt: skip


def _preview_comment(
    ctx: ActionContext, data: CommentAddInput, summary: str, pending: bool
) -> ApprovalPreview:
    current = _live(ctx, data.id)
    if current is None:
        return _gone("comment", summary, pending)
    return ApprovalPreview(
        kind="comment", summary=summary, target=_name(current),
        fields=[_field("comment", "Comment", None, data.body)] if pending else [],
    )  # fmt: skip


def register(registry: ActionRegistry) -> None:
    """Teach the approval cards what each agent-held Board write would change."""

    def line(action: str) -> Callable[[ActionContext, BaseModel], str]:
        def summary(ctx: ActionContext, data: BaseModel) -> str:
            return summary_of(ctx, action, data.model_dump(mode="json", exclude_unset=True))

        return summary

    update_line = line("board.tasks.update")
    move_line = line("board.tasks.move")
    create_line = line("board.tasks.create")
    comment_line = line("board.comments.add")

    @registry.previewer("board.tasks.update", update_line)
    def update(ctx: ActionContext, data: TaskUpdateInput, pending: bool) -> ApprovalPreview:
        return _preview_update(ctx, data, update_line(ctx, data), pending)

    @registry.previewer("board.tasks.move", move_line)
    def move(ctx: ActionContext, data: TaskMoveInput, pending: bool) -> ApprovalPreview:
        return _preview_move(ctx, data, move_line(ctx, data), pending)

    @registry.previewer("board.tasks.create", create_line)
    def create(ctx: ActionContext, data: TaskCreateInput, pending: bool) -> ApprovalPreview:
        return _preview_create(ctx, data, create_line(ctx, data), pending)

    @registry.previewer("board.comments.add", comment_line)
    def comment(ctx: ActionContext, data: CommentAddInput, pending: bool) -> ApprovalPreview:
        return _preview_comment(ctx, data, comment_line(ctx, data), pending)
