"""Capture failures: which step failed, a machine code, attempts and a dismissed flag.

The plain-language reason lives in the existing `error` column. Rows that failed before this
revision get a neutral reason, because their stored text may hold raw internal detail.

Revision ID: 0003
Revises: 0002
"""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

STATEMENTS = [
    "ALTER TABLE source_snapshots ADD COLUMN failed_step TEXT",
    "ALTER TABLE source_snapshots ADD COLUMN failure_code TEXT",
    "ALTER TABLE source_snapshots ADD COLUMN failed_at TEXT",
    "ALTER TABLE source_snapshots ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE source_snapshots ADD COLUMN dismissed_at TEXT",
    # 1 while one worker owns the Distill step for this page (see snapshots.claim_distill).
    "ALTER TABLE source_snapshots ADD COLUMN distilling INTEGER NOT NULL DEFAULT 0",
    "UPDATE source_snapshots SET failed_step = 'fetch', failure_code = 'unknown', "
    "failed_at = created, error = 'Studiolo did not record why this capture failed.' "
    "WHERE status = 'failed'",
]


def upgrade() -> None:
    """Add the failure columns and backfill old failed rows."""
    for statement in STATEMENTS:
        op.execute(statement)
