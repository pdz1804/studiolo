"""Let a model profile say how much its model should think.

Revision ID: 0016
Revises: 0015, or 0014 when the run-cost migration is not present.
"""

from pathlib import Path

from alembic import op

revision = "0016"
down_revision = "0015" if list(Path(__file__).parent.glob("0015_*.py")) else "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave existing profiles on their provider's default thinking ask."""
    op.execute("ALTER TABLE model_profiles ADD COLUMN thinking TEXT")


def downgrade() -> None:
    """Drop the owner's thinking choice."""
    op.execute("ALTER TABLE model_profiles DROP COLUMN thinking")
