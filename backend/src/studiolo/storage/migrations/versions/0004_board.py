"""Board tables: tasks, checklist items, comments, note links and task history.

Tasks are plain SQLite data (not vault notes). `order_key` is a fractional string compared with the
default BINARY collation, so a card's place is one column value and a move rewrites one row. Child
tables cascade, so purging a task removes everything that hangs off it; links to notes cascade from
the note side too. `board_counter` hands out task numbers (T-0001) that are never reused.

Revision ID: 0004
Revises: 0002
"""

from alembic import op

revision = "0004"
down_revision = "0002"  # merge: point at "0003" once the capture-failures migration lands
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE board_counter (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        next_seq INTEGER NOT NULL
    )""",
    "INSERT INTO board_counter (id, next_seq) VALUES (1, 1)",
    """CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        col TEXT NOT NULL CHECK (col IN ('inbox','todo','doing','review','done','blocked')),
        priority TEXT NOT NULL CHECK (priority IN ('must','should','could')),
        due TEXT,
        owner TEXT NOT NULL DEFAULT '',
        order_key TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted_at TEXT
    )""",
    "CREATE INDEX ix_tasks_board ON tasks(col, order_key) WHERE deleted_at IS NULL",
    """CREATE TABLE task_checklist (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        ord INTEGER NOT NULL
    )""",
    "CREATE INDEX ix_task_checklist_task ON task_checklist(task_id, ord)",
    """CREATE TABLE task_comments (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        body TEXT NOT NULL,
        created TEXT NOT NULL
    )""",
    "CREATE INDEX ix_task_comments_task ON task_comments(task_id, created)",
    """CREATE TABLE task_notes (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        PRIMARY KEY (task_id, note_id)
    )""",
    "CREATE INDEX ix_task_notes_note ON task_notes(note_id)",
    # Append-only: one row per change, newest last.
    """CREATE TABLE task_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        at TEXT NOT NULL,
        actor TEXT NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX ix_task_history_task ON task_history(task_id, id)",
    """CREATE TRIGGER task_history_append_only BEFORE UPDATE ON task_history
    BEGIN SELECT RAISE(ABORT, 'task_history is append-only'); END""",
]


def upgrade() -> None:
    """Create the board tables."""
    for statement in STATEMENTS:
        op.execute(statement)
