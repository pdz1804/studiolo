"""Agent proposals: pending approvals that target the board, described for the red-pen strip."""

from uuid import UUID

from sqlalchemy import text

from studiolo.contracts.approvals import ApprovalRecord, ApprovalStatus
from studiolo.contracts.board import COLUMN_LABELS, Column, ProposalsOutput, TaskProposal
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry, approvals
from studiolo.modules.board import store

HUMAN = frozenset({Surface.UI, Surface.CLI})
BOARD_PREFIX = "board."
MAX_PENDING = 200


def _uuid(value: object) -> UUID | None:
    try:
        return UUID(str(value))
    except ValueError:
        return None


def _column(value: object) -> Column | None:
    try:
        return Column(str(value))
    except ValueError:
        return None


def _ref_of(ctx: ActionContext, task_id: UUID | None) -> str:
    """Return the T-0001 label of the task a proposal points at, or a word if it is gone."""
    if task_id is None:
        return "a task"
    row = ctx.session.execute(
        text("SELECT seq FROM tasks WHERE id = :i"), {"i": str(task_id)}
    ).scalar()
    return "a missing task" if row is None else store.ref_of(int(row))


def _describe(ctx: ActionContext, record: ApprovalRecord) -> TaskProposal:
    task_id = _uuid(record.input.get("id"))
    column = _column(record.input.get("column"))
    ref = _ref_of(ctx, task_id)
    where = "" if column is None else f" to {COLUMN_LABELS[column]}"
    verbs = {
        "board.tasks.move": f"move {ref}{where}",
        "board.tasks.create": f"add “{record.input.get('title', 'a task')}”"
        f"{'' if column is None else f' in {COLUMN_LABELS[column]}'}",
        "board.comments.add": f"comment on {ref}",
    }
    return TaskProposal(
        approval_id=record.id, action=record.action, actor=record.actor, task_id=task_id,
        summary=verbs.get(record.action, f"{record.action.removeprefix(BOARD_PREFIX)} {ref}"),
        column=column, created_at=record.created_at,
    )  # fmt: skip


def register(registry: ActionRegistry) -> None:
    """Register the proposals read."""

    @registry.action(
        name="board.proposals.list", input=Empty, output=ProposalsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def proposals_list(ctx: ActionContext, _: Empty) -> ProposalsOutput:
        """List what agents asked to change on the board and the owner has not decided yet."""
        pending = approvals.list_records(ctx.session, ApprovalStatus.PENDING, MAX_PENDING)
        return ProposalsOutput(
            proposals=[
                _describe(ctx, record)
                for record in pending
                if record.action.startswith(BOARD_PREFIX)
            ]
        )
