"""Agent proposals: pending approvals that target the board, described for the red-pen strip."""

from studiolo.contracts.approvals import ApprovalRecord, ApprovalStatus
from studiolo.contracts.board import Column, ProposalsOutput, TaskProposal
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry, approvals
from studiolo.modules.board.preview import column_of, summary_of, uuid_of

HUMAN = frozenset({Surface.UI, Surface.CLI})
BOARD_PREFIX = "board."
MAX_PENDING = 200


def _describe(ctx: ActionContext, record: ApprovalRecord) -> TaskProposal:
    task_id = uuid_of(record.input.get("id"))
    column = column_of(record.input.get("column"))
    if column is None and record.action == "board.tasks.create":
        column = Column.INBOX  # held input keeps only what was set; a new task starts in Inbox
    return TaskProposal(
        approval_id=record.id, action=record.action, actor=record.actor, task_id=task_id,
        summary=summary_of(ctx, record.action, record.input),
        column=column, created_at=record.created_at,
        preview=approvals.preview_of(ctx, record),
    )  # fmt: skip


def register(registry: ActionRegistry) -> None:
    """Register the proposals read."""

    @registry.action(
        name="board.proposals.list", input=Empty, output=ProposalsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def proposals_list(ctx: ActionContext, _: Empty) -> ProposalsOutput:
        """List what agents asked to change on the board and the owner has not decided yet."""
        pending = approvals.list_records(
            ctx.session, ApprovalStatus.PENDING, MAX_PENDING, action_prefix=BOARD_PREFIX
        )
        return ProposalsOutput(proposals=[_describe(ctx, record) for record in pending])
