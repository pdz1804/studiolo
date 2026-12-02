"""Actions on what hangs off a task: checklist lines, comments and links to notes."""

from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.board import (
    ChecklistAddInput,
    ChecklistEditInput,
    ChecklistRemoveInput,
    ChecklistToggleInput,
    CommentAddInput,
    NoteLinkInput,
    TaskDetail,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.board import store
from studiolo.modules.board.task_actions import link_note

HUMAN = frozenset({Surface.UI, Surface.CLI})
# An agent can comment on a card (its words wait for approval like every agent write).
COMMENTERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})


def _item_exists(ctx: ActionContext, task_id: UUID, item_id: UUID) -> None:
    row = ctx.session.execute(
        text("SELECT 1 FROM task_checklist WHERE id = :i AND task_id = :t"),
        {"i": str(item_id), "t": str(task_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "checklist item not found")


def _changed(ctx: ActionContext, task_id: UUID, kind: str, detail: str) -> TaskDetail:
    """Close an edit: touch the task, log it, tell the board, return the fresh task."""
    store.touch(ctx.session, task_id)
    store.record(ctx.session, task_id, ctx.caller, kind, detail)
    fresh = store.detail(ctx.session, task_id)
    ctx.emit("task.updated", {"id": str(fresh.id), "ref": fresh.ref})
    return fresh


def register(registry: ActionRegistry) -> None:
    """Register the checklist, comment and note-link actions."""

    @registry.action(
        name="board.checklist.add", input=ChecklistAddInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def checklist_add(ctx: ActionContext, data: ChecklistAddInput) -> TaskDetail:
        """Add a line to the end of a task's checklist."""
        store.summary(ctx.session, data.id)
        last = ctx.session.execute(
            text("SELECT COALESCE(MAX(ord), 0) FROM task_checklist WHERE task_id = :t"),
            {"t": str(data.id)},
        ).scalar_one()
        ctx.session.execute(
            text(
                "INSERT INTO task_checklist (id, task_id, text, done, ord) VALUES (:i,:t,:x,0,:o)"
            ),
            {"i": str(new_id()), "t": str(data.id), "x": data.text.strip(), "o": int(last) + 1},
        )
        return _changed(ctx, data.id, "checklist", f"added: {data.text.strip()}")

    @registry.action(
        name="board.checklist.toggle", input=ChecklistToggleInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def checklist_toggle(ctx: ActionContext, data: ChecklistToggleInput) -> TaskDetail:
        """Tick or untick a checklist line."""
        store.summary(ctx.session, data.id)
        _item_exists(ctx, data.id, data.item_id)
        ctx.session.execute(
            text("UPDATE task_checklist SET done = :d WHERE id = :i"),
            {"d": int(data.done), "i": str(data.item_id)},
        )
        label = ctx.session.execute(
            text("SELECT text FROM task_checklist WHERE id = :i"), {"i": str(data.item_id)}
        ).scalar_one()
        return _changed(
            ctx, data.id, "checklist", f"{'ticked' if data.done else 'unticked'}: {label}"
        )

    @registry.action(
        name="board.checklist.edit", input=ChecklistEditInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def checklist_edit(ctx: ActionContext, data: ChecklistEditInput) -> TaskDetail:
        """Reword a checklist line."""
        store.summary(ctx.session, data.id)
        _item_exists(ctx, data.id, data.item_id)
        ctx.session.execute(
            text("UPDATE task_checklist SET text = :x WHERE id = :i"),
            {"x": data.text.strip(), "i": str(data.item_id)},
        )
        return _changed(ctx, data.id, "checklist", f"reworded: {data.text.strip()}")

    @registry.action(
        name="board.checklist.remove", input=ChecklistRemoveInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def checklist_remove(ctx: ActionContext, data: ChecklistRemoveInput) -> TaskDetail:
        """Delete a checklist line."""
        store.summary(ctx.session, data.id)
        _item_exists(ctx, data.id, data.item_id)
        label = ctx.session.execute(
            text("SELECT text FROM task_checklist WHERE id = :i"), {"i": str(data.item_id)}
        ).scalar_one()
        ctx.session.execute(
            text("DELETE FROM task_checklist WHERE id = :i"), {"i": str(data.item_id)}
        )
        return _changed(ctx, data.id, "checklist", f"removed: {label}")

    @registry.action(
        name="board.comments.add", input=CommentAddInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=COMMENTERS,
    )  # fmt: skip
    def comment_add(ctx: ActionContext, data: CommentAddInput) -> TaskDetail:
        """Comment on a task; the author is whoever is calling (`user` or `agent:<name>`)."""
        store.summary(ctx.session, data.id)
        ctx.session.execute(
            text(
                "INSERT INTO task_comments (id, task_id, author, body, created) "
                "VALUES (:i, :t, :a, :b, :c)"
            ),
            {
                "i": str(new_id()), "t": str(data.id), "a": store.author_of(ctx.caller),
                "b": data.body.strip(), "c": utc_now_iso(),
            },
        )  # fmt: skip
        return _changed(ctx, data.id, "comment", "")

    @registry.action(
        name="board.notes.link", input=NoteLinkInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def note_link(ctx: ActionContext, data: NoteLinkInput) -> TaskDetail:
        """Link a task to a note, so the task keeps the reason it exists."""
        store.summary(ctx.session, data.id)
        if not link_note(ctx, data.id, data.note_id):
            return store.detail(ctx.session, data.id)
        title = ctx.session.execute(
            text("SELECT title FROM notes WHERE id = :n"), {"n": str(data.note_id)}
        ).scalar_one()
        return _changed(ctx, data.id, "linked", str(title))

    @registry.action(
        name="board.notes.unlink", input=NoteLinkInput, output=TaskDetail,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def note_unlink(ctx: ActionContext, data: NoteLinkInput) -> TaskDetail:
        """Remove the link between a task and a note."""
        store.summary(ctx.session, data.id)
        title = ctx.session.execute(
            text(
                "SELECT n.title FROM task_notes l JOIN notes n ON n.id = l.note_id "
                "WHERE l.task_id = :t AND l.note_id = :n"
            ),
            {"t": str(data.id), "n": str(data.note_id)},
        ).scalar()
        if title is None:
            return store.detail(ctx.session, data.id)
        ctx.session.execute(
            text("DELETE FROM task_notes WHERE task_id = :t AND note_id = :n"),
            {"t": str(data.id), "n": str(data.note_id)},
        )
        return _changed(ctx, data.id, "unlinked", str(title))
