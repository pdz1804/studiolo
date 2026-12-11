"""Full-text search helpers: one folding function applied to both indexed text and queries."""

import re
import unicodedata

from sqlalchemy import text
from sqlalchemy.orm import Session

_TOKEN = re.compile(r"\w+", re.UNICODE)
# The tail of "what's" or "don't": left in, its lone letter would count as a word to look for.
_CONTRACTION = re.compile(r"['\u2019](?:s|t|d|m|re|ll|ve)\b", re.IGNORECASE)
# An ending is only trimmed when at least this much is left: "string" must not become "str".
_MIN_STEM = 4
# Shorter words are too common as the beginning of another word to match that way in a question.
_MIN_PREFIX = 3
# Words that carry no subject. A question ignores them, because "what is the ..." would match nearly
# every note. "ai" (Vietnamese "who") is left out on purpose: it is also a subject.
_FILLER = frozenset([
    "a", "about", "an", "and", "any", "are", "can", "did", "didn", "do", "does",
    "doesn", "don", "for", "from", "get", "go", "have",
    "how", "i", "in", "is", "isn", "it", "me", "my", "of", "on", "or", "should", "tell", "that",
    "the", "there", "this", "to", "was", "what", "when", "where", "which", "who", "why",
    "with", "you", "your",
    "bao", "bị", "các", "cái", "cho", "có", "của", "đã", "đang", "để", "đến", "được", "gì",
    "giúp", "hay", "khi", "không", "là", "làm", "lúc", "mà", "mình", "một", "nào", "nếu",
    "nhiều", "như", "những", "ở", "ra", "sao", "sẽ", "tại", "thế", "thì", "tôi", "trong", "từ",
    "và", "về", "vì", "với",
])  # fmt: skip


def fold(value: str) -> str:
    """NFC-normalize and fold the Vietnamese d-stroke, which FTS5 `remove_diacritics` leaves alone.

    All other diacritics are removed by the FTS5 tokenizer itself.
    """
    value = unicodedata.normalize("NFC", value)
    return value.replace("đ", "d").replace("Đ", "D")


def _bare(term: str) -> str:
    """Lowercase a term and drop its diacritics, the way the FTS5 tokenizer compares it."""
    decomposed = unicodedata.normalize("NFD", fold(term).lower())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


_BARE_FILLER = frozenset(_bare(word) for word in _FILLER)


def _is_filler(term: str) -> bool:
    """Whether a word says nothing about the subject.

    With its accents typed, a word is taken at its word: "là" (is) is filler and "lá" (leaf) is not.
    """
    return term.lower() in _FILLER or (term.isascii() and term.lower() in _BARE_FILLER)


def _stem(term: str) -> str:
    """Trim a common English ending, so "queries" and "tracked" find "query" and "tracking".

    The result is matched as a word beginning, so it only has to be the shared start.
    """
    if not term.isascii() or not term.isalpha() or len(term) <= _MIN_PREFIX:
        return term
    lowered = term.lower()
    for ending in ("ing", "ed"):
        if lowered.endswith(ending) and len(term) >= _MIN_STEM + len(ending):
            return term[: -len(ending)]
    if lowered.endswith("ies") and len(term) > _MIN_PREFIX + 2:
        return term[:-3]
    if lowered.endswith(("ches", "shes", "sses", "xes")):
        return term[:-2]
    if lowered.endswith("s") and not lowered.endswith("ss"):
        return term[:-1]
    return term


def match_query(query: str) -> str | None:
    """Build a safe FTS5 MATCH expression for a filter that narrows while the owner types.

    Every word must begin a word of the note. Every term is quoted, so nothing typed is read as FTS5
    syntax. None when there are no words.
    """
    terms = _TOKEN.findall(fold(query))
    if not terms:
        return None
    return " ".join(f'"{_stem(term)}"*' for term in terms)


def _question_term(word: str) -> str:
    """Quote one word of a question, matching it as a word beginning where that is safe."""
    # A word typed with accents is Vietnamese, where words take no endings: "giá" is not "giây".
    if word.isascii() and len(word) >= _MIN_PREFIX:
        return f'"{_stem(word)}"*'
    return f'"{fold(word)}"'


def _ranked(session: Session, expr: str, limit: int) -> list[str]:
    rows = session.execute(
        text(
            "SELECT f.note_id FROM notes_fts f JOIN notes n ON n.id = f.note_id "
            "WHERE notes_fts MATCH :q AND n.deleted_at IS NULL ORDER BY rank LIMIT :n"
        ),
        {"q": expr, "n": limit},
    ).all()
    return [str(row[0]) for row in rows]


def search_notes(session: Session, query: str, limit: int = 20) -> list[str]:
    """Return ids of live notes matching `query`, best match first.

    Notes holding every telling word win. Only when there are none do notes holding any of them
    count, because a question rarely uses exactly the words of the note that answers it.
    """
    words = _TOKEN.findall(_CONTRACTION.sub("", unicodedata.normalize("NFC", query)))
    if not words:
        return []
    telling = [word for word in words if not _is_filler(word)]
    terms = [_question_term(word) for word in telling or words]
    found = _ranked(session, " AND ".join(terms), limit)
    if found or not telling:
        return found
    return _ranked(session, " OR ".join(terms), limit)
