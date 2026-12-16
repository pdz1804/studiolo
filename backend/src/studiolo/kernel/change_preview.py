"""A text diff for approval cards: every changed character is shown, and the work is bounded.

Only text that did not change is ever left out. Matching cost grows far faster than text does, so
the matcher is only given small inputs; anything bigger shows as removed and added whole.
"""

import re
from collections.abc import Sequence
from difflib import SequenceMatcher
from typing import Literal

from studiolo.contracts.approvals import DiffPiece

HIDDEN = "… (unchanged text hidden)"
# Unchanged text kept beside a change, on each side of it.
CONTEXT_CHARS = 300
# The most the matcher is ever given: sentences per side, and word tokens per side for the whole
# text (shared by every changed block).
MAX_SEGMENTS = 200
MAX_WORD_TOKENS = 200

_CJK = "぀-ヿ㐀-鿿豈-﫿"
# Words, the white space between them and each punctuation mark or Chinese or Japanese character
# are separate tokens, so joining the pieces again gives back the text exactly.
_TOKEN = re.compile(rf"\s+|[{_CJK}]|[^\W{_CJK}]+|[^\w\s]")
# Sentences and lines: text up to and including its closing mark and the space after it.
_END = r"\n.!?\u3002\uff01\uff1f"
_SEGMENT = re.compile(rf"[^{_END}]+[{_END}]*\s*|[{_END}]+\s*")

Op = Literal["keep", "add", "del"]


def _common(a: Sequence[str], b: Sequence[str], limit: int) -> int:
    count = 0
    while count < limit and a[count] == b[count]:
        count += 1
    return count


def _context(text: str, *, head: bool, tail: bool) -> str:
    """Shorten unchanged text, keeping what touches a change: its start, its end or both."""
    keep_start = CONTEXT_CHARS if head else 0
    keep_end = CONTEXT_CHARS if tail else 0
    if len(text) <= keep_start + keep_end + len(HIDDEN):
        return text
    return text[:keep_start] + HIDDEN + (text[-keep_end:] if keep_end else "")


def _piece(op: Op, text: str) -> list[DiffPiece]:
    return [DiffPiece(op=op, text=text)] if text else []


def _replaced(old: str, new: str) -> list[DiffPiece]:
    return _piece("del", old) + _piece("add", new)


def _matched(old: list[str], new: list[str]) -> list[tuple[str, str, str]]:
    """Each run as (tag, old text, new text). Only ever called with bounded inputs."""
    codes = SequenceMatcher(a=old, b=new, autojunk=False).get_opcodes()
    return [(tag, "".join(old[a0:a1]), "".join(new[b0:b1])) for tag, a0, a1, b0, b1 in codes]


def _middle(old: str, new: str) -> list[DiffPiece]:
    """Diff the part between the common start and end: by sentence, then by word where small."""
    a, b = _SEGMENT.findall(old), _SEGMENT.findall(new)
    if len(a) > MAX_SEGMENTS or len(b) > MAX_SEGMENTS:
        return _replaced(old, new)
    budget = MAX_WORD_TOKENS
    pieces: list[DiffPiece] = []
    for tag, gone, came in _matched(a, b):
        if tag == "equal":
            pieces += _piece("keep", gone)
            continue
        words, other = _TOKEN.findall(gone), _TOKEN.findall(came)
        size = max(len(words), len(other))
        if size > budget:
            pieces += _replaced(gone, came)
            continue
        budget -= size
        for word_tag, was, now in _matched(words, other):
            pieces += _piece("keep", was) if word_tag == "equal" else _replaced(was, now)
    return pieces


def word_diff(before: str, after: str) -> list[DiffPiece]:
    """Return what stays, goes and arrives between two texts, in reading order.

    Everything removed or added is there in full. Unchanged text far from any change is replaced
    by a mark.
    """
    old, new = _TOKEN.findall(before), _TOKEN.findall(after)
    shortest = min(len(old), len(new))
    start = _common(old, new, shortest)
    end = _common(old[::-1], new[::-1], shortest - start)
    pieces = _piece("keep", "".join(old[:start]))
    pieces += _middle("".join(old[start : len(old) - end]), "".join(new[start : len(new) - end]))
    pieces += _piece("keep", "".join(old[len(old) - end :]))

    merged: list[DiffPiece] = []
    for piece in pieces:
        if merged and merged[-1].op == piece.op:
            merged[-1] = DiffPiece(op=piece.op, text=merged[-1].text + piece.text)
        else:
            merged.append(piece)
    last = len(merged) - 1
    return [
        DiffPiece(op="keep", text=_context(p.text, head=i > 0, tail=i < last))
        if p.op == "keep"
        else p
        for i, p in enumerate(merged)
    ]
