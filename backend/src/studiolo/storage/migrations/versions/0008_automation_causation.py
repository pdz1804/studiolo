"""Carry the causing agent run through approvals, and the causation chain through automation runs.

`approvals.run_id` remembers which agent run asked for a held write, so the event the approved
write emits still points back at that run. `automation_runs.causation` lists the automations
(oldest first) whose runs led to this one through events; it is how the scheduler refuses loops.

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
    "ALTER TABLE automation_runs ADD COLUMN causation TEXT NOT NULL DEFAULT '[]'",
]


def upgrade() -> None:
    """Add the two provenance columns."""
    for statement in STATEMENTS:
        op.execute(statement)
