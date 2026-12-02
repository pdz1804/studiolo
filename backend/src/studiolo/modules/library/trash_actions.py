"""Trash actions: list every deleted Library item, restore one, or delete it forever."""

from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import (
    Empty,
    PurgedOutput,
    RestoredOutput,
    TrashItem,
    TrashListOutput,
    TrashTargetInput,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.kernel.invoke import run_in_uow
from studiolo.modules.library import collection_actions, note_actions

HUMAN = frozenset({Surface.UI, Surface.CLI})


def _run_registered(ctx: ActionContext, name: str, task_id: UUID) -> dict[str, object]:
    """Run another module's action by name via the registry (modules never import each other)."""
    spec = ctx.kernel.registry.get(name)
    # approved=True skips the gate, so only a surface the inner action itself serves may use it.
    if ctx.caller.surface not in spec.surfaces:
        raise AppError(ErrorCode.SURFACE_NOT_EXPOSED, f"{name} is not available here")
    result = run_in_uow(
        ctx.kernel,
        ctx.uow,
        spec,
        spec.input_model.model_validate({"id": str(task_id)}),
        ctx.caller,
        approved=True,  # this action already passed the gate; never ask twice
    )
    assert result.output is not None  # a human caller is never held by the approval gate
    return result.output.model_dump(mode="json")


def register(registry: ActionRegistry) -> None:
    """Register the trash actions."""

    @registry.action(
        name="library.trash.list", input=Empty, output=TrashListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def trash_list(ctx: ActionContext, _: Empty) -> TrashListOutput:
        """List trashed notes, collections and tasks, newest first."""
        rows = ctx.session.execute(
            text(
                "SELECT 'note', id, title, deleted_at FROM notes WHERE deleted_at IS NOT NULL "
                "UNION ALL SELECT 'collection', id, name, deleted_at FROM collections "
                "WHERE deleted_at IS NOT NULL "
                "UNION ALL SELECT 'task', id, printf('T-%04d ', seq) || title, deleted_at "
                "FROM tasks WHERE deleted_at IS NOT NULL ORDER BY 4 DESC, 2"
            )
        ).all()
        return TrashListOutput(
            items=[
                TrashItem(kind=r[0], id=UUID(str(r[1])), title=str(r[2]), deleted_at=str(r[3]))
                for r in rows
            ]
        )

    @registry.action(
        name="library.trash.restore", input=TrashTargetInput, output=RestoredOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def trash_restore(ctx: ActionContext, data: TrashTargetInput) -> RestoredOutput:
        """Restore one trashed item to where it was; it comes back with the same id."""
        if data.kind == "note":
            note = note_actions.restore_note(ctx, data.id)
            return RestoredOutput(kind="note", id=note.id, title=note.title)
        if data.kind == "task":
            task = _run_registered(ctx, "board.tasks.restore", data.id)
            return RestoredOutput(kind="task", id=data.id, title=f"{task['ref']} {task['title']}")
        collection = collection_actions.restore_collection(ctx, data.id)
        return RestoredOutput(kind="collection", id=collection.id, title=collection.name)

    @registry.action(
        name="library.trash.purge", input=TrashTargetInput, output=PurgedOutput,
        permission=Permission.DANGEROUS, surfaces=HUMAN,
    )  # fmt: skip
    def trash_purge(ctx: ActionContext, data: TrashTargetInput) -> PurgedOutput:
        """Delete a trashed item forever (a note's file, history and index rows, or a task)."""
        if data.kind == "note":
            ctx.kernel.vault.purge_note(ctx.uow, data.id)
        elif data.kind == "collection":
            collection_actions.purge_collection(ctx, data.id)
        elif data.kind == "task":
            _run_registered(ctx, "board.tasks.purge", data.id)
        else:  # pragma: no cover - the Literal type already rejects it
            raise AppError(ErrorCode.INVALID_INPUT, "unknown trash kind")
        return PurgedOutput(kind=data.kind, id=data.id)
