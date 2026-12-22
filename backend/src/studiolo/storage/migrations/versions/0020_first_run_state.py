"""Keep an existing installation with data from being shown the first-run guide as if new.

Revision ID: 0020
Revises: 0019
"""

from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

DATA_TABLES = (
    "notes",
    "collections",
    "tasks",
    "chat_threads",
    "memory_facts",
    "model_profiles",
    "app_settings",
    "automations",
    "source_snapshots",
    "approvals",
    "runs",
    "events",
    "review_items",
    "agent_state",
)


def upgrade() -> None:
    """Mark the guide as dismissed when this database already holds owner data."""
    has_data = " OR ".join(f"EXISTS (SELECT 1 FROM {table})" for table in DATA_TABLES)
    op.execute(
        "INSERT INTO app_settings (key, value_json, updated) "
        "SELECT 'settings.first_run', '{\"status\": \"dismissed\"}', "
        "strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE "
        f"{has_data} ON CONFLICT (key) DO NOTHING"
    )


def downgrade() -> None:
    """Forget the saved guide state."""
    op.execute("DELETE FROM app_settings WHERE key = 'settings.first_run'")
