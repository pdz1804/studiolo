"""Keep attachment history after files are removed.

The old schema cannot distinguish a clean chat from one whose files were removed.
Existing chats therefore require memory approval. New chats begin clean.

Revision ID: 0013
Revises: 0012
"""

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None

STATEMENTS = [
    "ALTER TABLE chat_threads ADD COLUMN has_had_files INTEGER NOT NULL DEFAULT 0 "
    "CHECK (has_had_files IN (0,1))",
    "UPDATE chat_threads SET has_had_files = 1",
    """CREATE TRIGGER chat_files_history AFTER INSERT ON chat_files
    BEGIN
        UPDATE chat_threads SET has_had_files = 1 WHERE id = NEW.thread_id;
    END""",
]


def upgrade() -> None:
    """Backfill uncertain history and mark future attachments in their write transaction."""
    for statement in STATEMENTS:
        op.execute(statement)
