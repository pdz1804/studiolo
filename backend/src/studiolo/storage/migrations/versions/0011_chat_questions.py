"""Questions the assistant asked the owner in a chat, and what the owner answered.

A question outlives the app: the run that asked it has ended, and the model history saved with the
thread ends with the unanswered call. `answer_json` stays empty until the run that used the answer
has been saved, so a stopped or failed run leaves the question open to answer again.

Revision ID: 0011
Revises: 0010
"""

from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE chat_questions (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        call_id TEXT NOT NULL,
        question TEXT NOT NULL,
        style TEXT NOT NULL,
        options_json TEXT NOT NULL,
        answer_json TEXT,
        created TEXT NOT NULL,
        answered_at TEXT
    )""",
    "CREATE UNIQUE INDEX ux_chat_questions_call ON chat_questions(thread_id, call_id)",
    "CREATE INDEX ix_chat_questions_open ON chat_questions(thread_id, answered_at)",
]


def upgrade() -> None:
    """Create the questions table."""
    for statement in STATEMENTS:
        op.execute(statement)
