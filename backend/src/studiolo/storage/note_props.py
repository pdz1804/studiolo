"""Tags and note properties mirrored from frontmatter into SQLite (so reindex can rebuild them)."""

import json
from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.usage import NoteWriter

OUTSIDE_AGENT_AUTHORS = frozenset({"mcp", "cli-agent"})


def writer_of(author: str | None, imported: bool = False) -> NoteWriter:
    """Classify a note's stored author; anything unrecognised is unknown, never the owner."""
    if imported:
        return "import"
    if author == "user":
        return "owner"
    if author is not None and author.startswith("agent:"):
        return "app_agent"
    if author in OUTSIDE_AGENT_AUTHORS:
        return "outside_agent"
    return "unknown"


def normalize_tags(raw: Iterable[object]) -> list[str]:
    """Trim, drop a leading '#', lowercase and dedupe tags, keeping first-seen order."""
    seen: dict[str, None] = {}
    for item in raw:
        tag = str(item).strip().lstrip("#").strip().lower()
        if tag:
            seen.setdefault(tag, None)
    return list(seen)


def normalize_questions(raw: Iterable[object]) -> list[str]:
    """Trim questions and drop blanks, keeping first-seen order."""
    seen: dict[str, None] = {}
    for item in raw:
        if item is None:
            continue
        question = str(item).strip()
        if question:
            seen.setdefault(question, None)
    return list(seen)


def _text_or_none(value: object) -> str | None:
    return None if value is None or str(value).strip() == "" else str(value)


def sync_from_meta(session: Session, note_id: UUID, meta: dict[str, Any]) -> None:
    """Replace a note's tags and its source/snapshot/author/questions props from its frontmatter.

    The `collection` key (a name) is resolved case-insensitively to a live collection, which is
    created when missing, so a reindex rebuilds collections and membership from the files.
    """
    key = str(note_id)
    raw_tags: object = meta.get("tags", [])
    tags = normalize_tags(raw_tags if isinstance(raw_tags, list) else [raw_tags])  # type: ignore[reportUnknownArgumentType]  # YAML value
    raw_questions: object = meta.get("questions", [])
    listed_questions: list[object] = (
        list(raw_questions) if isinstance(raw_questions, list) else [raw_questions]  # type: ignore[reportUnknownArgumentType]  # YAML value
    )
    questions = normalize_questions(listed_questions)
    session.execute(text("DELETE FROM note_tags WHERE note_id = :i"), {"i": key})
    for tag in tags:
        session.execute(
            text("INSERT INTO note_tags (note_id, tag) VALUES (:i, :t)"), {"i": key, "t": tag}
        )
    session.execute(
        text(
            "INSERT INTO note_props (note_id, collection_id, source_url, snapshot_id, author, "
            "import_hash, questions_json) VALUES (:i, :c, :u, :s, :a, :h, :q) "
            "ON CONFLICT(note_id) DO UPDATE SET "
            "collection_id = excluded.collection_id, source_url = excluded.source_url, "
            "snapshot_id = excluded.snapshot_id, author = excluded.author, "
            "import_hash = excluded.import_hash, questions_json = excluded.questions_json"
        ),
        {
            "i": key,
            "c": _collection_id(session, meta.get("collection")),
            "u": _text_or_none(meta.get("source_url")),
            "s": _text_or_none(meta.get("snapshot_id")),
            "a": _text_or_none(meta.get("author")),
            "h": _text_or_none(meta.get("import_hash")),
            "q": json.dumps(questions, ensure_ascii=False) if questions else None,
        },
    )


def _collection_id(session: Session, name: object) -> str | None:
    """Find (or create) the live collection called `name`; None when the note is unfiled."""
    label = _text_or_none(name)
    if label is None:
        return None
    label = label.strip()
    row = session.execute(
        text("SELECT id FROM collections WHERE name = :n COLLATE NOCASE AND deleted_at IS NULL"),
        {"n": label},
    ).first()
    if row is not None:
        return str(row[0])
    collection_id, now = str(new_id()), utc_now_iso()
    session.execute(
        text("INSERT INTO collections (id, name, created, updated) VALUES (:i, :n, :c, :c)"),
        {"i": collection_id, "n": label, "c": now},
    )
    return collection_id
