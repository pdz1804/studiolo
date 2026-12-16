"""Helpers for describing what a held write would change: a bounded text diff and a size cap."""

import re
from difflib import SequenceMatcher

from studiolo.contracts.approvals import DiffPiece

# One side of a text change is shown whole up to this many characters; beyond it the card carries
# the start of each side and no word diff, so a list of approvals stays small and quick.
MAX_SHOWN_CHARS = 10_000
SHORTENED = "… (shortened)"
# A changed block is compared word by word only up to this many tokens a side; a bigger block shows
# as removed and added whole. Matching cost grows faster than the text does.
MAX_BLOCK_TOKENS = 200

# Words, the white space between them and each punctuation mark are separate tokens, so joining the
# pieces again gives back the text exactly and "outline." to "outline now." keeps "outline".
_TOKEN = re.compile(r"\s+|\w+|[^\w\s]")
# Sentences and lines: text up to and including its closing mark and the space after it.
_SEGMENT = re.compile(r"[^\n.!?]+[.!?\n]*\s*|[.!?\n]+\s*")


def shortened(value: str) -> str:
    """Cut a long text to what a card shows, saying so."""
    return value if len(value) <= MAX_SHOWN_CHARS else value[:MAX_SHOWN_CHARS] + SHORTENED


def _words(old: str, new: str) -> list[DiffPiece]:
    a, b = _TOKEN.findall(old), _TOKEN.findall(new)
    if len(a) > MAX_BLOCK_TOKENS or len(b) > MAX_BLOCK_TOKENS:
        return _replaced(old, new)
    pieces: list[DiffPiece] = []
    for tag, a0, a1, b0, b1 in SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if tag == "equal":
            pieces.append(DiffPiece(op="keep", text="".join(a[a0:a1])))
            continue
        if a1 > a0:
            pieces.append(DiffPiece(op="del", text="".join(a[a0:a1])))
        if b1 > b0:
            pieces.append(DiffPiece(op="add", text="".join(b[b0:b1])))
    return pieces


def _replaced(old: str, new: str) -> list[DiffPiece]:
    return ([DiffPiece(op="del", text=old)] if old else []) + (
        [DiffPiece(op="add", text=new)] if new else []
    )


def word_diff(before: str, after: str) -> list[DiffPiece] | None:
    """Return the runs of words that stay, go and arrive between two texts, in reading order.

    Sentences are matched first and only the sentences that changed are compared word by word, so
    the cost stays low for long text. None when either side is too long to show a diff of.
    """
    if len(before) > MAX_SHOWN_CHARS or len(after) > MAX_SHOWN_CHARS:
        return None
    old, new = _SEGMENT.findall(before), _SEGMENT.findall(after)
    pieces: list[DiffPiece] = []
    for tag, a0, a1, b0, b1 in SequenceMatcher(a=old, b=new, autojunk=False).get_opcodes():
        if tag == "equal":
            pieces.append(DiffPiece(op="keep", text="".join(old[a0:a1])))
        else:
            pieces.extend(_words("".join(old[a0:a1]), "".join(new[b0:b1])))
    return pieces
