"""Library, capture and agent-run tables.

Collections, tags and note properties index the vault; versions, review items, source snapshots
and run steps are plain SQLite data. Collection membership lives here only (not in the files).

Revision ID: 0002
Revises: 0001
"""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

STATEMENTS = [
    """CREATE TABLE collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted_at TEXT
    )""",
    # Names are unique among live collections only, so a trashed name can be reused.
    "CREATE UNIQUE INDEX ux_collections_live_name ON collections(name COLLATE NOCASE) "
    "WHERE deleted_at IS NULL",
    # Notes a trashed collection held, so restoring it can re-file them.
    """CREATE TABLE collection_trashed_members (
        collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        PRIMARY KEY (collection_id, note_id)
    )""",
    """CREATE TABLE note_tags (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        PRIMARY KEY (note_id, tag)
    )""",
    "CREATE INDEX ix_note_tags_tag ON note_tags(tag)",
    # source_url/snapshot_id/author come from the note's frontmatter; collection_id is index-only.
    """CREATE TABLE note_props (
        note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
        source_url TEXT,
        snapshot_id TEXT,
        author TEXT
    )""",
    "CREATE INDEX ix_note_props_collection ON note_props(collection_id)",
    # Append-only: one full-text row per write of a note.
    """CREATE TABLE note_versions (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        author TEXT NOT NULL,
        reason TEXT,
        created TEXT NOT NULL,
        PRIMARY KEY (note_id, version)
    )""",
    """CREATE TRIGGER note_versions_append_only BEFORE UPDATE ON note_versions
    BEGIN SELECT RAISE(ABORT, 'note_versions is append-only'); END""",
    # Readable text of a captured page. untrusted stays 1: it is never promoted to trusted.
    """CREATE TABLE source_snapshots (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        final_url TEXT,
        title TEXT,
        attribution TEXT,
        content TEXT,
        sha256 TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued','fetching','fetched','failed')),
        error TEXT,
        untrusted INTEGER NOT NULL DEFAULT 1,
        run_id TEXT,
        created TEXT NOT NULL,
        fetched_at TEXT
    )""",
    "CREATE INDEX ix_snapshots_status ON source_snapshots(status)",
    # What an agent proposes; only the owner's accept turns it into a vault note.
    """CREATE TABLE review_items (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_url TEXT,
        snapshot_id TEXT,
        run_id TEXT,
        author TEXT NOT NULL,
        tainted INTEGER NOT NULL,
        created TEXT NOT NULL,
        decided_at TEXT,
        note_id TEXT
    )""",
    "CREATE INDEX ix_review_status ON review_items(status, created)",
    "ALTER TABLE runs ADD COLUMN subject TEXT",
    "ALTER TABLE runs ADD COLUMN model_profile TEXT",
    "ALTER TABLE runs ADD COLUMN steps INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0",
    """CREATE TABLE run_steps (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        n INTEGER NOT NULL,
        kind TEXT NOT NULL,
        name TEXT,
        detail TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (run_id, n)
    )""",
]


def upgrade() -> None:
    """Create the library, capture and run-step tables."""
    for statement in STATEMENTS:
        op.execute(statement)
