"""Waiting for a monthly budget, and the kind of question a chat is asking.

A capture keeps its stored page while it waits for the budget, marked by `waiting_for_budget`.
An automation attempt waits in the queue with its own `waiting_for_budget` flag. A chat question
can be the budget question (send this one, or allow the rest of the month) and keeps the message
that was refused until the owner answers.

Revision ID: 0018
Revises: 0017
"""

from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the waiting flags and the chat question kind and waiting message."""
    op.execute(
        "ALTER TABLE source_snapshots ADD COLUMN waiting_for_budget INTEGER NOT NULL DEFAULT 0"
    )
    op.execute(
        "ALTER TABLE automation_runs ADD COLUMN waiting_for_budget INTEGER NOT NULL DEFAULT 0"
    )
    op.execute("ALTER TABLE chat_questions ADD COLUMN kind TEXT NOT NULL DEFAULT 'ask'")
    op.execute("ALTER TABLE chat_questions ADD COLUMN pending_text TEXT")


def downgrade() -> None:
    """Drop the waiting flags and the chat question kind and waiting message."""
    op.execute("ALTER TABLE chat_questions DROP COLUMN pending_text")
    op.execute("ALTER TABLE chat_questions DROP COLUMN kind")
    op.execute("ALTER TABLE automation_runs DROP COLUMN waiting_for_budget")
    op.execute("ALTER TABLE source_snapshots DROP COLUMN waiting_for_budget")
