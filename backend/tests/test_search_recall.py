"""Keyword search must find the note that answers a question, not only its exact words."""

import pytest
from tests.lib_helpers import call

from studiolo.contracts.permissions import Surface
from studiolo.kernel import Kernel
from studiolo.storage.search import match_query

NOTES = {
    "WAL mode in SQLite": "Write-ahead logging lets readers work while one writer appends. "
    "Checkpoints copy the log back into the database file. A long reader delays them.",
    "Ownership in Rust": "Each value has one owner. Borrowing lends a reference without moving it. "
    "The borrow checker rejects dangling references.",
    "Vector index basics": "An approximate index trades recall for speed. HNSW builds a layered "
    "graph; IVF splits the space into cells.",
    "Spaced repetition": "Review a card just before you forget it. Intervals grow after every "
    "successful recall.",
    "Server-sent events": "The server keeps one HTTP response open and streams text events. The "
    "browser reconnects by itself with Last-Event-ID.",
    "Phở bò": "Nước dùng ninh xương bò từ sáu đến tám tiếng. Nướng gừng và hành trước khi cho vào.",
    "Cách pha cà phê phin": "Tráng phin bằng nước sôi, ủ bột ba mươi giây rồi mới rót đầy.",
    "Học từ vựng tiếng Nhật": "Mỗi ngày mười từ mới, ôn lại bằng thẻ ghi nhớ vào buổi tối.",
    "Quang hợp": "Lá cây dùng ánh sáng để biến nước và khí các-bô-níc thành đường và ô-xi.",
    "Đường đi bộ ở Đà Lạt": "Đi quanh hồ Tuyền Lâm mất khoảng ba giờ, nên mang áo mưa.",
}

# Asked the way a person asks, so most share only some words with the note that answers them.
QUESTIONS = [
    ("What is a checkpoint?", "WAL mode in SQLite"),
    ("why does a long reader slow the database down", "WAL mode in SQLite"),
    ("How does write-ahead logging help concurrency?", "WAL mode in SQLite"),
    ("which note explains borrowing", "Ownership in Rust"),
    ("Who owns a value in Rust?", "Ownership in Rust"),
    ("difference between HNSW and IVF", "Vector index basics"),
    ("how do vector indexes work", "Vector index basics"),
    ("When should I review my cards?", "Spaced repetition"),
    ("how do repetitions help memory", "Spaced repetition"),
    ("How does the browser reconnect to a stream?", "Server-sent events"),
    ("sse event id", "Server-sent events"),
    ("Nấu nước dùng phở trong bao lâu?", "Phở bò"),
    ("nuoc dung ninh bao nhieu tieng", "Phở bò"),
    ("cách pha phin cho ngon", "Cách pha cà phê phin"),
    ("ủ cà phê mấy giây", "Cách pha cà phê phin"),
    ("Mỗi ngày nên học bao nhiêu từ vựng?", "Học từ vựng tiếng Nhật"),
    ("mình ôn tiếng Nhật lúc nào", "Học từ vựng tiếng Nhật"),
    ("Cây tạo ra ô-xi như thế nào?", "Quang hợp"),
    ("quang hợp cần những gì", "Quang hợp"),
    ("đi bộ quanh hồ mất mấy tiếng", "Đường đi bộ ở Đà Lạt"),
]
MIN_FOUND = 18


@pytest.fixture
def library(kernel: Kernel) -> Kernel:
    """Ten short notes, half of them Vietnamese."""
    for title, body in NOTES.items():
        call(kernel, "library.notes.create", {"title": title, "body": body})
    return kernel


def titles(kernel: Kernel, query: str) -> list[str]:
    """Titles the assistant gets for a query, best first."""
    hits = call(kernel, "search.query", {"q": query}, surface=Surface.AGENT).hits
    return [hit.title for hit in hits]


def test_questions_find_the_note_that_answers_them(library: Kernel) -> None:
    first = {q: (titles(library, q) or ["nothing"])[0] for q, _ in QUESTIONS}
    missed = {q: first[q] for q, wanted in QUESTIONS if first[q] != wanted}
    assert len(QUESTIONS) - len(missed) >= MIN_FOUND, missed


def test_a_word_finds_its_singular_and_plural(library: Kernel) -> None:
    for query in ("checkpoint", "checkpoints", "Checkpoints", "index", "indexes", "reconnecting"):
        assert titles(library, query), query


def test_the_tail_of_a_contraction_is_not_a_word_to_look_for(library: Kernel) -> None:
    body = "It's fun, and Bob's tips don't fail."
    call(library, "library.notes.create", {"title": "Bob's notes", "body": body})
    for query in ("What's the weather?", "how\u2019s it going", "why doesn't it rain"):
        assert titles(library, query) == [], query
    assert titles(library, "What's a checkpoint?") == ["WAL mode in SQLite"]


def test_an_unrelated_question_finds_nothing(library: Kernel) -> None:
    for query in ("What is the capital of France?", "Giá vàng hôm nay là bao nhiêu?", "what is it"):
        assert titles(library, query) == [], query


def test_a_subject_that_looks_like_a_filler_word_still_counts(library: Kernel) -> None:
    call(library, "library.notes.create", {"title": "AI agents", "body": "They call tools."})
    assert titles(library, "what does AI mean for me?")[0] == "AI agents"
    assert titles(library, "lá là gì?")[0] == "Quang hợp"


def test_notes_with_every_word_hide_notes_with_only_some(library: Kernel) -> None:
    assert titles(library, "vector index") == ["Vector index basics"]


def test_the_library_filter_still_needs_every_word(library: Kernel) -> None:
    def listed(q: str) -> list[str]:
        return [n.title for n in call(library, "library.notes.list", {"q": q}).notes]

    assert listed("vect ind") == ["Vector index basics"]  # it narrows while a word is typed
    assert listed("vector phở") == []


def test_nothing_typed_is_read_as_search_syntax(library: Kernel) -> None:
    for query in ('"', "a OR", "NEAR(", "title:", "wal*", "-wal", "AND NOT"):
        titles(library, query)
    assert match_query('wal" OR "x') == '"wal"* "OR"* "x"*'
