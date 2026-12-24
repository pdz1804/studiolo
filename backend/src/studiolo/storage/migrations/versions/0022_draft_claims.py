"""Keep a draft's claims and their server-checked quote marks.

Revision ID: 0022
Revises: 0021
"""

from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the nullable claims column to drafts."""
    op.execute("ALTER TABLE review_items ADD COLUMN claims_json TEXT")


def downgrade() -> None:
    """Drop the claims column."""
    op.execute("ALTER TABLE review_items DROP COLUMN claims_json")
