"""Helpers for describing what a held write would change: a word-level text diff."""

import re
from difflib import SequenceMatcher

from studiolo.contracts.approvals import DiffPiece

# Words, the white space between them and each punctuation mark are separate tokens, so joining the
# pieces again gives back the text exactly and "outline." to "outline now." keeps "outline".
_TOKEN = re.compile(r"\s+|\w+|[^\w\s]")


def word_diff(before: str, after: str) -> list[DiffPiece]:
    """Return the runs of words that stay, go and arrive between two texts, in reading order."""
    old = _TOKEN.findall(before)
    new = _TOKEN.findall(after)
    pieces: list[DiffPiece] = []
    for tag, a0, a1, b0, b1 in SequenceMatcher(a=old, b=new, autojunk=False).get_opcodes():
        if tag == "equal":
            pieces.append(DiffPiece(op="keep", text="".join(old[a0:a1])))
            continue
        if a1 > a0:
            pieces.append(DiffPiece(op="del", text="".join(old[a0:a1])))
        if b1 > b0:
            pieces.append(DiffPiece(op="add", text="".join(new[b0:b1])))
    return pieces
