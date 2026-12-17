"""Record the input tokens of the last request in a run.

Revision ID: 0014
Revises: 0013
"""

from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave the last request unknown for existing runs."""
    op.execute("ALTER TABLE runs ADD COLUMN last_request_input_tokens INTEGER")


def downgrade() -> None:
    """Drop the last-request measurement."""
    op.execute("ALTER TABLE runs DROP COLUMN last_request_input_tokens")
