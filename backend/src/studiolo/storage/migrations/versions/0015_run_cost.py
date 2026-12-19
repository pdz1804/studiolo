"""Record provider, model, cache/reasoning tokens, cost, price version and locality on each run.

Revision ID: 0015
Revises: 0014
"""

from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

COLUMNS = (
    "provider TEXT",
    "model_id TEXT",
    "cache_read_tokens INTEGER",
    "cache_write_tokens INTEGER",
    "reasoning_tokens INTEGER",
    "cost_usd REAL",
    "price_version TEXT",
    "is_local INTEGER",
)


def upgrade() -> None:
    """Leave cost tracking columns empty for existing runs (before cost tracking)."""
    for column in COLUMNS:
        op.execute(f"ALTER TABLE runs ADD COLUMN {column}")


def downgrade() -> None:
    """Drop cost tracking columns from runs."""
    for column in reversed(COLUMNS):
        name = column.split()[0]
        op.execute(f"ALTER TABLE runs DROP COLUMN {name}")
