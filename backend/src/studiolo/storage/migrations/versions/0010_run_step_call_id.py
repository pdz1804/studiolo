"""Remember which tool call a run step belongs to.

Calls to a tool can run at the same time and answer in any order, so the order of the steps cannot
say which result belongs to which call. `call_id` is the model's id for the call, kept on both the
call step and its result step. It is nullable: runs saved before this have none.

Revision ID: 0010
Revises: 0009
"""

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the call id column."""
    op.execute("ALTER TABLE run_steps ADD COLUMN call_id TEXT")
