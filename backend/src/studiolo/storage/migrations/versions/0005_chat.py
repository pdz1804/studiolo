"""Chat threads and messages, plus the on/off switch of each agent.

`history_json` keeps the model-facing message history of a thread (what the next answer needs);
`chat_messages` keeps what the screen shows, with the sources an answer cited and the run behind it.
`tainted` is per thread: once untrusted content has entered a thread it stays attenuated.

Revision ID: 0005
Revises: 0004
"""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE agent_state (
        agent_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL
    )""",
    """CREATE TABLE chat_threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        tainted INTEGER NOT NULL DEFAULT 0,
        history_json TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted_at TEXT
    )""",
    "CREATE INDEX ix_chat_threads_updated ON chat_threads(deleted_at, updated)",
    """CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        agent_id TEXT,
        run_id TEXT,
        sources_json TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL
    )""",
    "CREATE UNIQUE INDEX ux_chat_messages_seq ON chat_messages(thread_id, seq)",
]


def upgrade() -> None:
    """Create the chat tables and the agent switch table."""
    for statement in STATEMENTS:
        op.execute(statement)
