"""Files of a chat, facts remembered between chats, chat summaries and app settings.

A file's bytes live on disk under its generated id, never under its name, so no path is stored.
`message_id` is the message a file was sent with, empty until it is sent.
A remembered fact belongs to the owner, not to a chat: deleting the chat it came from keeps it.
`origin` keeps saying a chat suggested it after that chat is gone. `memory_uses` has one row per
chat that was given a fact.

`chat_threads.summary` stands for the first `summary_history_len` entries of `history_json`. The
unit is model messages, not `chat_messages.seq`, because only the model history shows where a tool
call and its result can be cut apart.

`model_profiles.can_read_images` empty means "ask the model library". A setting with no row has its
default, which lives in code.

Revision ID: 0012
Revises: 0011
"""

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE chat_files (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        media_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        pages INTEGER,
        message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
        created TEXT NOT NULL
    )""",
    "CREATE INDEX ix_chat_files_thread ON chat_files(thread_id, created)",
    "CREATE INDEX ix_chat_files_message ON chat_files(message_id)",
    """CREATE TABLE memory_facts (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('owner','chat')),
        thread_id TEXT REFERENCES chat_threads(id) ON DELETE SET NULL,
        created TEXT NOT NULL,
        updated TEXT NOT NULL
    )""",
    "CREATE INDEX ix_memory_facts_thread ON memory_facts(thread_id)",
    """CREATE TABLE memory_uses (
        thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
        fact_id TEXT NOT NULL REFERENCES memory_facts(id) ON DELETE CASCADE,
        used_at TEXT NOT NULL,
        PRIMARY KEY (thread_id, fact_id)
    )""",
    "CREATE INDEX ix_memory_uses_fact ON memory_uses(fact_id)",
    "ALTER TABLE chat_threads ADD COLUMN summary TEXT",
    "ALTER TABLE chat_threads ADD COLUMN summary_history_len INTEGER",
    "ALTER TABLE model_profiles ADD COLUMN can_read_images INTEGER "
    "CHECK (can_read_images IN (0,1))",
    """CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated TEXT NOT NULL
    )""",
]


def upgrade() -> None:
    """Create the file, memory and settings tables and add the new columns."""
    for statement in STATEMENTS:
        op.execute(statement)
