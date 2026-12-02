"""Spaced review schedule, automations and their run history.

`note_recall` holds one SM-2 style schedule per note the owner has graded. `automations` are
trigger -> agent run definitions (soft delete via `deleted_at`, so the Trash can restore them);
`automation_runs` records every attempt with a plain-sentence error. Skills live on disk, not here.

Revision ID: 0007
Revises: 0006
"""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE note_recall (
        note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        ease REAL NOT NULL,
        interval_days INTEGER NOT NULL,
        reps INTEGER NOT NULL,
        due_on TEXT NOT NULL,
        last_reviewed TEXT NOT NULL
    )""",
    "CREATE INDEX ix_note_recall_due ON note_recall(due_on)",
    """CREATE TABLE automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        kind TEXT NOT NULL CHECK (kind IN ('cron','event','file')),
        cron TEXT,
        topic TEXT,
        watch_path TEXT,
        agent_id TEXT NOT NULL,
        skill TEXT,
        prompt TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted_at TEXT,
        next_run_at TEXT,
        last_run_at TEXT,
        last_status TEXT,
        last_error TEXT
    )""",
    """CREATE TABLE automation_runs (
        id TEXT PRIMARY KEY,
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        trigger_text TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued','running','retrying','succeeded','failed')),
        attempt INTEGER NOT NULL DEFAULT 1,
        run_id TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        retry_at TEXT,
        error TEXT,
        summary TEXT
    )""",
    "CREATE INDEX ix_automation_runs_auto ON automation_runs(automation_id, created_at)",
]


def upgrade() -> None:
    """Create the review schedule and automation tables."""
    for statement in STATEMENTS:
        op.execute(statement)
