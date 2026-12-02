"""Model Profiles: which provider and model each named profile uses (keys live in the keychain).

Revision ID: 0005
Revises: 0002
"""

from alembic import op

revision = "0005"
down_revision = "0003"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE model_profiles (
        name TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        base_url TEXT,
        temperature REAL,
        max_tokens INTEGER,
        updated TEXT NOT NULL
    )""",
]


def upgrade() -> None:
    """Create the model-profile table."""
    for statement in STATEMENTS:
        op.execute(statement)
