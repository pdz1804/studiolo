"""Kernel tables: notes index, chunks (ADR 0008 columns), FTS, outbox, events, approvals, runs.

Revision ID: 0001
Revises:
"""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

STATEMENTS = [
    # Index of vault notes; the Markdown file stays the source of truth.
    """CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft','accepted')),
        tainted INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT NOT NULL,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted_at TEXT
    )""",
    # Every vector records its model, dimension and normalization (ADR 0008) from the start.
    """CREATE TABLE chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        ord INTEGER NOT NULL,
        text TEXT NOT NULL,
        embedding_model_id TEXT,
        dim INTEGER,
        normalization TEXT,
        vector BLOB,
        UNIQUE (note_id, ord)
    )""",
    # Folds Vietnamese diacritics; the stray letter d-stroke is folded in code (see search.py).
    """CREATE VIRTUAL TABLE notes_fts USING fts5(
        note_id UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2'
    )""",
    """CREATE TABLE outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        relayed_at TEXT
    )""",
    "CREATE INDEX ix_outbox_pending ON outbox(id) WHERE relayed_at IS NULL",
    # AUTOINCREMENT keeps ids monotonic so SSE clients can resume with Last-Event-ID.
    """CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
    )""",
    """CREATE TABLE approvals (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        action_version INTEGER NOT NULL,
        input_json TEXT NOT NULL,
        surface TEXT NOT NULL,
        actor TEXT NOT NULL,
        tainted INTEGER NOT NULL,
        idempotency_key TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending','approved','denied')),
        created_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT,
        reason TEXT,
        result_json TEXT
    )""",
    "CREATE INDEX ix_approvals_status ON approvals(status, created_at)",
    """CREATE TABLE idempotency_keys (
        key TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    )""",
    # Skeleton of the agent run log; steps arrive with the agent runtime.
    """CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        agent_id TEXT,
        action TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT
    )""",
]


def upgrade() -> None:
    """Create the kernel tables."""
    for statement in STATEMENTS:
        op.execute(statement)
