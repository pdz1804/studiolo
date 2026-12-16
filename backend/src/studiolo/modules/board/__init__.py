"""Board module: tasks with columns, checklists, comments, note links and agent proposals.

Tasks live in SQLite (not the vault). Every capability is an action in the registry; an agent's
write is held by the approval gate and shows up in `board.proposals.list`.
"""

from studiolo.kernel import ActionRegistry
from studiolo.modules.board import detail_actions, preview, proposal_actions, task_actions


def register_board_actions(registry: ActionRegistry) -> None:
    """Register every Board action (explicit, so an empty registry stays possible)."""
    for part in (task_actions, detail_actions, proposal_actions, preview):
        part.register(registry)


__all__ = ["register_board_actions"]
