"""Carry the causing agent run through approvals and captures, and the chain through runs.

`approvals.run_id` and `source_snapshots.caused_by_run` remember which agent run asked, so the
events a held write or a later capture emits still point back at that run.
`automation_runs.causation` lists the automations (oldest first) whose runs led to this one through
events; it is how the scheduler refuses loops.

Revision ID: 0008
Revises: 0007
"""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

STATEMENTS = [
    "ALTER TABLE approvals ADD COLUMN run_id TEXT",
    "ALTER TABLE source_snapshots ADD COLUMN caused_by_run TEXT",
    "ALTER TABLE automation_runs ADD COLUMN causation TEXT NOT NULL DEFAULT '[]'",
]


def upgrade() -> None:
    """Add the provenance columns."""
    for statement in STATEMENTS:
        op.execute(statement)
