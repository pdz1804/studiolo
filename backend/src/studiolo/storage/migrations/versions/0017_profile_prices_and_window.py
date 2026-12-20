"""Let a model profile carry its own prices and context window size.

Revision ID: 0017
Revises: 0016.
"""

from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave existing profiles on shipped prices and windows (or the unknown default)."""
    op.execute("ALTER TABLE model_profiles ADD COLUMN input_price_per_mtok REAL")
    op.execute("ALTER TABLE model_profiles ADD COLUMN cached_input_price_per_mtok REAL")
    op.execute("ALTER TABLE model_profiles ADD COLUMN output_price_per_mtok REAL")
    op.execute("ALTER TABLE model_profiles ADD COLUMN window_size INTEGER")


def downgrade() -> None:
    """Drop the owner's own prices and window size."""
    op.execute("ALTER TABLE model_profiles DROP COLUMN window_size")
    op.execute("ALTER TABLE model_profiles DROP COLUMN output_price_per_mtok")
    op.execute("ALTER TABLE model_profiles DROP COLUMN cached_input_price_per_mtok")
    op.execute("ALTER TABLE model_profiles DROP COLUMN input_price_per_mtok")
