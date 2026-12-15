"""Keep a tool result whole in the run log, next to its short preview.

`run_steps.detail` is a short preview (2,000 characters). `full_detail` holds the whole tool result
(up to 1,000,000 characters) when it was longer, so the owner can open it later even though the
model only ever saw the first 12,000.

Revision ID: 0009
Revises: 0008
"""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the full-result column."""
    op.execute("ALTER TABLE run_steps ADD COLUMN full_detail TEXT")
