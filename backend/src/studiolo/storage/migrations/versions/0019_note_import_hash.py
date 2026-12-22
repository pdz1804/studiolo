"""Remember the source content hash of imported notes so a second import skips them.

Revision ID: 0019
Revises: 0018
"""

from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the source content hash to note properties."""
    op.execute("ALTER TABLE note_props ADD COLUMN import_hash TEXT")
    op.execute("CREATE INDEX ix_note_props_import_hash ON note_props(import_hash)")


def downgrade() -> None:
    """Drop the source content hash."""
    op.execute("DROP INDEX ix_note_props_import_hash")
    op.execute("ALTER TABLE note_props DROP COLUMN import_hash")
