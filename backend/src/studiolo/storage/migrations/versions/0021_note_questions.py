"""Keep recall questions on pending drafts and mirror a note's questions for review.

Revision ID: 0021
Revises: 0020
"""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the nullable questions columns to drafts and note properties."""
    op.execute("ALTER TABLE review_items ADD COLUMN questions_json TEXT")
    op.execute("ALTER TABLE note_props ADD COLUMN questions_json TEXT")


def downgrade() -> None:
    """Drop the questions columns."""
    op.execute("ALTER TABLE note_props DROP COLUMN questions_json")
    op.execute("ALTER TABLE review_items DROP COLUMN questions_json")
