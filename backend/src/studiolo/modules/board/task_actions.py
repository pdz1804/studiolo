"""Task actions: list, get, create, update, move, duplicate, delete to Trash, restore, purge."""

from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.board import (
    COLUMN_LABELS,
    Column,
    TaskCreateInput,
    TaskDetail,
    TaskForNoteInput,
    TaskIdInput,
    TaskMoveInput,
    TaskPurgedOutput,
    TasksListInput,
    TasksListOutput,
    TaskSummary,
    TaskTrashedOutput,
    TaskUpdateInput,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.board import store
from studiolo.storage import note_index

HUMAN = frozenset({Surface.UI, Surface.CLI})
READERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
# Agents may read the board and propose new cards, edits and moves; the rest is for people.
PROPOSERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
_INSERT_TASK = (
    "INSERT INTO tasks (id, seq, title, description, col, priority, due, owner, order_key, "
    "version, created, updated) VALUES (:id, :seq, :title, :desc, :col, :pri, :due, :owner, "
    ":key, 1, :now, :now)"
)
_INSERT_ITEM = (
    "INSERT INTO task_checklist (id, task_id, text, done, ord) VALUES (:i, :t, :x, 0, :o)"
)


def _announce(ctx: ActionContext, topic: str, task: TaskSummary) -> None:
    ctx.emit(topic, {"id": str(task.id), "ref": task.ref})


def link_note(ctx: ActionContext, task_id: UUID, note_id: UUID) -> bool:
    """Link a live note to a task; True when the link is new. Trashed notes cannot be linked."""
    note = note_index.get_by_id(ctx.session, note_id)
    if note is None or note.deleted_at is not None:
        raise AppError(ErrorCode.NOT_FOUND, "note not found")
    result = ctx.session.execute(
        text("INSERT OR IGNORE INTO task_notes (task_id, note_id) VALUES (:t, :n)"),
        {"t": str(task_id), "n": str(note_id)},
    )
    return bool(result.rowcount)  # type: ignore[attr-defined]  # CursorResult at runtime


NO_MATCH_HINT = (
    "No task contains these words. It may be written in another language or with other words: "
    "call board_tasks_list again without q and choose the task by its meaning."
)


def _matches(task: TaskSummary, query: str, description: str) -> bool:
    haystack = store.plain(f"{task.ref} {task.title} {description}")
    return all(word in haystack for word in store.plain(query).split())


def list_tasks(ctx: ActionContext, data: TasksListInput) -> TasksListOutput:
    """Live tasks in board order, filtered by column, priority, due date, owner and text."""
    found = store.list_summaries(ctx.session)
    if data.column is not None:
        found = [t for t in found if t.column is data.column]
    if data.priority is not None:
        found = [t for t in found if t.priority is data.priority]
    if data.due_on_or_before is not None:
        cutoff = data.due_on_or_before
        found = [t for t in found if t.due is not None and t.due <= cutoff]
    if not data.include_done:
        found = [t for t in found if t.column is not Column.DONE]
    if data.owner is not None:
        wanted = data.owner.strip().casefold()
        found = [t for t in found if t.owner.strip().casefold() == wanted]
    if data.q and data.q.strip():
        descriptions = {
            str(r[0]): str(r[1])
            for r in ctx.session.execute(text("SELECT id, description FROM tasks"))
        }
        found = [t for t in found if _matches(t, data.q, descriptions.get(str(t.id), ""))]
    hint = NO_MATCH_HINT if data.q and not found else None
    return TasksListOutput(tasks=found[: data.limit], total=len(found), hint=hint)


def _create(ctx: ActionContext, data: TaskCreateInput) -> TaskDetail:
    seq = store.next_seq(ctx.session)
    task_id = new_id()
    now = utc_now_iso()
    key = store.place(ctx.session, data.column)
    ctx.session.execute(
        text(_INSERT_TASK),
        {
            "id": str(task_id), "seq": seq, "title": data.title.strip(), "desc": data.description,
            "col": data.column.value, "pri": data.priority.value,
            "due": None if data.due is None else data.due.isoformat(), "owner": data.owner.strip(),
            "key": key, "now": now,
        },
    )  # fmt: skip
    for order, line in enumerate(data.checklist, start=1):
        if line.strip():
            ctx.session.execute(
                text(_INSERT_ITEM),
                {"i": str(new_id()), "t": str(task_id), "x": line.strip(), "o": order},
            )
    for note_id in dict.fromkeys(data.note_ids):
        link_note(ctx, task_id, note_id)
    store.record(ctx.session, task_id, ctx.caller, "created", f"in {COLUMN_LABELS[data.column]}")
    created = store.detail(ctx.session, task_id)
    _announce(ctx, "task.created", created)
    return created


def _change(label: str, old: object, new: object) -> str:
    return f"{label}: {old or 'none'} → {new or 'none'}"


def _update(ctx: ActionContext, data: TaskUpdateInput) -> TaskDetail:
    current = store.detail(ctx.session, data.id)
    if current.version != data.expected_version:
        raise AppError(ErrorCode.CONFLICT, "this task changed since you opened it")
    given = data.model_fields_set
    sets: dict[str, object] = {}
    notes: list[str] = []
    if data.title is not None and data.title.strip() != current.title:
        sets["title"] = data.title.strip()
        notes.append("title changed")
    if data.description is not None and data.description != current.description:
        sets["description"] = data.description
        notes.append("description edited")
    if data.priority is not None and data.priority is not current.priority:
        sets["priority"] = data.priority.value
        notes.append(_change("priority", current.priority.value, data.priority.value))
    if "due" in given and data.due != current.due:
        sets["due"] = None if data.due is None else data.due.isoformat()
        notes.append(_change("due", current.due, data.due))
    if data.owner is not None and data.owner.strip() != current.owner:
        sets["owner"] = data.owner.strip()
        notes.append(_change("owner", current.owner, data.owner.strip()))
    moved = data.column is not None and data.column is not current.column
    if not sets and not moved:
        return current
    if sets:
        assignments = ", ".join(f"{name} = :{name}" for name in sets)  # names are literals above
        ctx.session.execute(
            text(
                f"UPDATE tasks SET {assignments}, version = version + 1, updated = :now "
                "WHERE id = :id"
            ),
            {**sets, "now": utc_now_iso(), "id": str(data.id)},
        )
    if moved and data.column is not None:
        key = store.place(ctx.session, data.column, exclude=data.id)
        ctx.session.execute(
            text(
                "UPDATE tasks SET col = :c, order_key = :k, version = version + 1, updated = :u "
                "WHERE id = :i"
            ),
            {"c": data.column.value, "k": key, "u": utc_now_iso(), "i": str(data.id)},
        )
        notes.append(f"moved {COLUMN_LABELS[current.column]} → {COLUMN_LABELS[data.column]}")
    store.record(ctx.session, data.id, ctx.caller, "updated", "; ".join(notes))
    updated = store.detail(ctx.session, data.id)
    _announce(ctx, "task.moved" if moved and not sets else "task.updated", updated)
    return updated


def _move(ctx: ActionContext, data: TaskMoveInput) -> TaskDetail:
    current = store.detail(ctx.session, data.id)
    if data.before_id == data.id:
        return current  # dropped onto itself
    if data.column is current.column and store.already_placed(
        ctx.session, data.id, data.column, data.before_id
    ):
        return current  # nothing to do: no key rewrite, no version bump, no event
    key = store.place(ctx.session, data.column, before_id=data.before_id, exclude=data.id)
    ctx.session.execute(
        text("UPDATE tasks SET col = :c, order_key = :k, updated = :u WHERE id = :i"),
        {"c": data.column.value, "k": key, "u": utc_now_iso(), "i": str(data.id)},
    )
    if data.column is not current.column:
        store.record(
            ctx.session, data.id, ctx.caller, "moved",
            f"{COLUMN_LABELS[current.column]} → {COLUMN_LABELS[data.column]}",
        )  # fmt: skip
    moved = store.detail(ctx.session, data.id)
    _announce(ctx, "task.moved", moved)
    return moved


def _duplicate(ctx: ActionContext, data: TaskIdInput) -> TaskDetail:
    source = store.detail(ctx.session, data.id)
    seq = store.next_seq(ctx.session)
    copy_id = new_id()
    now = utc_now_iso()
    key = store.place(ctx.session, source.column, after_id=source.id)
    ctx.session.execute(
        text(_INSERT_TASK),
        {
            "id": str(copy_id), "seq": seq, "title": f"{source.title} (copy)",
            "desc": source.description, "col": source.column.value, "pri": source.priority.value,
            "due": None if source.due is None else source.due.isoformat(), "owner": source.owner,
            "key": key, "now": now,
        },
    )  # fmt: skip
    for item in source.checklist:
        ctx.session.execute(
            text(
                "INSERT INTO task_checklist (id, task_id, text, done, ord) VALUES (:i,:t,:x,0,:o)"
            ),
            {"i": str(new_id()), "t": str(copy_id), "x": item.text, "o": item.order},
        )
    for note in source.notes:
        ctx.session.execute(
            text("INSERT INTO task_notes (task_id, note_id) VALUES (:t, :n)"),
            {"t": str(copy_id), "n": str(note.id)},
        )
    store.record(ctx.session, copy_id, ctx.caller, "created", f"copy of {source.ref}")
    copy = store.detail(ctx.session, copy_id)
    _announce(ctx, "task.created", copy)
    return copy


def register(registry: ActionRegistry) -> None:
    """Register the task actions."""

    @registry.action(
        name="board.tasks.list", input=TasksListInput, output=TasksListOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def tasks_list(ctx: ActionContext, data: TasksListInput) -> TasksListOutput:
        """List live tasks in board order, filtered by column, priority, due date, owner or text."""
        return list_tasks(ctx, data)

    @registry.action(
        name="board.tasks.get", input=TaskIdInput, output=TaskDetail,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def tasks_get(ctx: ActionContext, data: TaskIdInput) -> TaskDetail:
        """Open one task with its checklist, linked notes, comments and history."""
        return store.detail(ctx.session, data.id, allow_trashed=True)

    @registry.action(
        name="board.tasks.for_note", input=TaskForNoteInput, output=TasksListOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def tasks_for_note(ctx: ActionContext, data: TaskForNoteInput) -> TasksListOutput:
        """List the live tasks that use a note."""
        found = store.summaries_for_note(ctx.session, data.note_id)
        return TasksListOutput(tasks=found, total=len(found))

    @registry.action(
        name="board.tasks.create", input=TaskCreateInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=PROPOSERS, idempotent=True,
    )  # fmt: skip
    def tasks_create(ctx: ActionContext, data: TaskCreateInput) -> TaskDetail:
        """Add a task at the end of a column (an agent's request waits for approval)."""
        return _create(ctx, data)

    @registry.action(
        name="board.tasks.update", input=TaskUpdateInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=PROPOSERS,
    )  # fmt: skip
    def tasks_update(ctx: ActionContext, data: TaskUpdateInput) -> TaskDetail:
        """Edit a task; refused with CONFLICT when `expected_version` is stale."""
        return _update(ctx, data)

    @registry.action(
        name="board.tasks.move", input=TaskMoveInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=PROPOSERS, idempotent=True,
    )  # fmt: skip
    def tasks_move(ctx: ActionContext, data: TaskMoveInput) -> TaskDetail:
        """Move a task to a column, before another card or at the end (an agent's waits)."""
        return _move(ctx, data)

    @registry.action(
        name="board.tasks.duplicate", input=TaskIdInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def tasks_duplicate(ctx: ActionContext, data: TaskIdInput) -> TaskDetail:
        """Copy a task (checklist unticked, same notes) right after the original."""
        return _duplicate(ctx, data)

    @registry.action(
        name="board.tasks.delete", input=TaskIdInput, output=TaskTrashedOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def tasks_delete(ctx: ActionContext, data: TaskIdInput) -> TaskTrashedOutput:
        """Move a task to Trash; restore brings it back."""
        task = store.summary(ctx.session, data.id)
        stamp = utc_now_iso()
        ctx.session.execute(
            text("UPDATE tasks SET deleted_at = :d, updated = :d WHERE id = :i"),
            {"d": stamp, "i": str(data.id)},
        )
        store.record(ctx.session, data.id, ctx.caller, "trashed", "")
        _announce(ctx, "task.trashed", task)
        return TaskTrashedOutput(id=task.id, ref=task.ref, deleted_at=stamp)

    @registry.action(
        name="board.tasks.restore", input=TaskIdInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def tasks_restore(ctx: ActionContext, data: TaskIdInput) -> TaskDetail:
        """Bring a trashed task back to its old place, or the column end if that is taken."""
        task = store.summary(ctx.session, data.id, allow_trashed=True)
        if task.deleted_at is None:
            raise AppError(ErrorCode.CONFLICT, "this task is not in the trash")
        # Delete leaves the old key on the row; keep the old slot unless a live card took the key.
        taken = ctx.session.execute(
            text(
                "SELECT 1 FROM tasks WHERE col = :c AND order_key = :k AND deleted_at IS NULL "
                "AND id != :i"
            ),
            {"c": task.column.value, "k": task.order_key, "i": str(task.id)},
        ).first()
        key = (
            store.place(ctx.session, task.column, exclude=task.id)
            if taken is not None
            else task.order_key
        )
        ctx.session.execute(
            text("UPDATE tasks SET deleted_at = NULL, order_key = :k, updated = :u WHERE id = :i"),
            {"k": key, "u": utc_now_iso(), "i": str(data.id)},
        )
        store.record(ctx.session, data.id, ctx.caller, "restored", "")
        restored = store.detail(ctx.session, data.id)
        _announce(ctx, "task.restored", restored)
        return restored

    @registry.action(
        name="board.tasks.purge", input=TaskIdInput, output=TaskPurgedOutput,
        permission=Permission.DANGEROUS, surfaces=HUMAN,
    )  # fmt: skip
    def tasks_purge(ctx: ActionContext, data: TaskIdInput) -> TaskPurgedOutput:
        """Delete a trashed task forever (checklist, comments, links and history go with it)."""
        task = store.summary(ctx.session, data.id, allow_trashed=True)
        if task.deleted_at is None:
            raise AppError(ErrorCode.CONFLICT, "move the task to Trash before deleting it forever")
        ctx.session.execute(text("DELETE FROM tasks WHERE id = :i"), {"i": str(data.id)})
        _announce(ctx, "task.purged", task)
        return TaskPurgedOutput(id=task.id, ref=task.ref)
