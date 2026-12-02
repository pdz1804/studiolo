"""Fractional order keys: a card's place in a column is one string, so a move rewrites one row.

A key is a base-62 fraction (`0.d1d2d3...`) written with an ASCII-ordered alphabet, so plain string
comparison (Python, and SQLite's default BINARY collation) is the same as numeric order. Keys never
end in the lowest digit, which keeps every key unique and leaves room between any two neighbours.
Each insert between two keys adds about one character per 5 inserts at the same spot, so a column is
rebalanced to evenly spaced short keys once a key passes `MAX_KEY_LENGTH`.
"""

ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
BASE = len(ALPHABET)
MAX_KEY_LENGTH = 16
_INDEX = {char: i for i, char in enumerate(ALPHABET)}


def is_valid(key: str) -> bool:
    """Return True for a non-empty key of alphabet characters that does not end in `0`."""
    return bool(key) and key[-1] != ALPHABET[0] and all(c in _INDEX for c in key)


def between(lo: str | None, hi: str | None) -> str:
    """Return a key strictly between `lo` and `hi` (None means the start or end of the column).

    Raises ValueError when `lo >= hi` (equal neighbours cannot be split; the caller rebalances).
    """
    if lo is not None and hi is not None and lo >= hi:
        raise ValueError(f"no key fits between {lo!r} and {hi!r}")
    low = lo or ""
    out: list[str] = []
    tight = hi is not None  # still equal to `hi` so far, so `hi` still bounds the next digit
    i = 0
    while True:
        d_lo = _INDEX[low[i]] if i < len(low) else 0
        d_hi = (_INDEX[hi[i]] if i < len(hi) else 0) if tight and hi is not None else BASE
        if d_hi - d_lo > 1:
            out.append(ALPHABET[(d_lo + d_hi) // 2])
            return "".join(out)
        out.append(ALPHABET[d_lo])
        if d_hi > d_lo:
            tight = False  # now strictly below `hi`
        i += 1


def spread(count: int) -> list[str]:
    """`count` evenly spaced, increasing, short keys (used to rebalance a column)."""
    if count <= 0:
        return []
    width = 1
    while BASE**width < (count + 1) * 4:  # leave gaps so later inserts rarely lengthen a key
        width += 1
    step = BASE**width // (count + 1)
    keys: list[str] = []
    for n in range(1, count + 1):
        value = n * step
        digits: list[str] = []
        for _ in range(width):
            value, rem = divmod(value, BASE)
            digits.append(ALPHABET[rem])
        keys.append("".join(reversed(digits)).rstrip(ALPHABET[0]))
    return keys
