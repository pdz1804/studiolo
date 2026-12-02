"""Full-text search helpers: one folding function applied to both indexed text and queries."""

import re
import unicodedata

from sqlalchemy import text
from sqlalchemy.orm import Session

_TOKEN = re.compile(r"\w+", re.UNICODE)


def fold(value: str) -> str:
    """NFC-normalize and fold the Vietnamese d-stroke, which FTS5 `remove_diacritics` leaves alone.

    All other diacritics are removed by the FTS5 tokenizer itself.
    """
    value = unicodedata.normalize("NFC", value)
    return value.replace("đ", "d").replace("Đ", "D")


def match_query(query: str) -> str | None:
    """Build a safe FTS5 MATCH expression (every term quoted, AND-ed); None when empty."""
    terms = _TOKEN.findall(fold(query))
    if not terms:
        return None
    return " ".join(f'"{term}"' for term in terms)


def search_notes(session: Session, query: str, limit: int = 20) -> list[str]:
    """Return ids of live notes matching `query`, best match first."""
    expr = match_query(query)
    if expr is None:
        return []
    rows = session.execute(
        text(
            "SELECT f.note_id FROM notes_fts f JOIN notes n ON n.id = f.note_id "
            "WHERE notes_fts MATCH :q AND n.deleted_at IS NULL ORDER BY rank LIMIT :n"
        ),
        {"q": expr, "n": limit},
    ).all()
    return [str(row[0]) for row in rows]
