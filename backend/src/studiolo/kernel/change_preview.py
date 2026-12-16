"""A text diff for approval cards: every changed character is shown, and the work is bounded.

Only text that did not change is ever left out. The two texts are lined up on what occurs exactly
once in each (lines, then sentences, then words), so the cost grows about as fast as the text does.
What lies between is compared token by token with a fixed amount of search work per text. When that
runs out, the stretch is shown as removed and added whole and the result says it is not pinpointed.
"""

import re
from bisect import bisect_left
from collections import Counter
from collections.abc import Callable, Sequence
from functools import lru_cache
from itertools import groupby
from typing import Literal, NamedTuple

from studiolo.contracts.approvals import DiffPiece

HIDDEN = "… (unchanged text hidden)"
# Unchanged text kept beside a change, on each side of it.
CONTEXT_CHARS = 300
# A run without a break longer than this is compared character by character, so that one edit in
# it does not replace the whole run.
LONG_RUN = 40
# Search steps the token comparison may take for one text, all its stretches together.
SEARCH_STEPS = 300_000
# Equal tokens compared in one go.
BLOCK = 32
# Units that may be looked at, all told, while lining the two texts up.
LINE_UP_UNITS = 2_000_000
# A stretch this short that could not be compared is still easy to read as a whole.
SHORT_CHARS = 200

_CJK = "぀-ヿ㐀-鿿豈-﫿"
# Words, the white space between them and each punctuation mark or Chinese or Japanese character
# are separate tokens, so joining the pieces again gives back the text exactly.
_TOKEN = re.compile(rf"\s+|[{_CJK}]|[^\W{_CJK}]+|[^\w\s]")
# Sentences and lines: text up to and including its closing mark and the space after it.
_END = r"\n.!?\u3002\uff01\uff1f"
_SEGMENT = re.compile(rf"[^{_END}]+[{_END}]*\s*|[{_END}]+\s*")

Op = Literal["keep", "add", "del"]
Run = tuple[Op, str]


class TextDiff(NamedTuple):
    """The pieces in reading order, and whether every change was found exactly."""

    pieces: list[DiffPiece]
    pinpointed: bool


def _lines(text: str) -> list[str]:
    return text.splitlines(keepends=True)


def _sentences(text: str) -> list[str]:
    return _SEGMENT.findall(text)


def _tokens(text: str) -> list[str]:
    units: list[str] = []
    for token in _TOKEN.findall(text):
        units.extend(token if len(token) > LONG_RUN else (token,))
    return units


# Coarse to fine; the last one is what gets compared when nothing lines up.
_LEVELS: tuple[Callable[[str], list[str]], ...] = (_lines, _sentences, _tokens)


class _Gap(NamedTuple):
    old: list[str]
    new: list[str]
    level: int


def _common(a: Sequence[str], b: Sequence[str], limit: int) -> int:
    count = 0
    while count < limit and a[count] == b[count]:
        count += 1
    return count


def _anchors(old: list[str], new: list[str]) -> list[tuple[int, int]]:
    """Positions of units found once on each side, as the longest run in the same order."""
    once_old, once_new = Counter(old), Counter(new)
    where = {unit: j for j, unit in enumerate(new) if once_new[unit] == 1}
    pairs = [
        (i, where[unit])
        for i, unit in enumerate(old)
        if once_old[unit] == 1 and unit in where and not unit.isspace()
    ]
    # Longest increasing run of the new-side positions.
    ends: list[int] = []  # the smallest position that a run of each length can end on
    last: list[int] = []  # which pair that is
    before: list[int] = []  # the pair ahead of each pair in its run
    for index, (_, j) in enumerate(pairs):
        length = bisect_left(ends, j)
        before.append(last[length - 1] if length else -1)
        if length == len(ends):
            ends.append(j)
            last.append(index)
        else:
            ends[length], last[length] = j, index
    chain: list[tuple[int, int]] = []
    index = last[-1] if last else -1
    while index >= 0:
        chain.append(pairs[index])
        index = before[index]
    return chain[::-1]


class _Search:
    """The shortest edit script between two token lists (Myers), within a shared step budget."""

    def __init__(self, steps: int) -> None:
        self.steps = steps

    def script(self, old: list[str], new: list[str]) -> list[Run] | None:
        """Return the runs that turn `old` into `new`, or None when the budget ran out."""
        n, m = len(old), len(new)
        # Round d costs at least d steps, so the budget also limits how far it can get.
        furthest = min(n + m, int((2 * max(self.steps, 0)) ** 0.5) + 1)
        offset = furthest + 1
        reach = [0] * (2 * offset + 1)  # per diagonal, how far into `old` it has got
        rounds: list[list[int]] = []
        left = self.steps  # a local, as this loop is where the time goes
        for d in range(furthest + 1):
            left -= d + 1
            for k in range(-d, d + 1, 2):
                i = offset + k
                down = k == -d or (k != d and reach[i - 1] < reach[i + 1])
                x = reach[i + 1] if down else reach[i - 1] + 1
                y = x - k
                if x < n and y < m and old[x] == new[y]:
                    start = x
                    # Long equal runs are compared a block at a time, which costs far less.
                    while (
                        x + BLOCK <= n
                        and y + BLOCK <= m
                        and old[x : x + BLOCK] == new[y : y + BLOCK]
                    ):
                        x += BLOCK
                        y += BLOCK
                    while x < n and y < m and old[x] == new[y]:
                        x += 1
                        y += 1
                    left -= (x - start) // BLOCK
                reach[i] = x
                if x >= n and y >= m:
                    self.steps = left
                    return _walk_back(old, new, rounds)
            if left < 0:
                break
            rounds.append(reach[offset - d : offset + d + 1])
        self.steps = left
        return None


def _walk_back(old: list[str], new: list[str], rounds: list[list[int]]) -> list[Run]:
    runs: list[Run] = []
    x, y = len(old), len(new)
    for d in range(len(rounds), 0, -1):
        reach = rounds[d - 1]  # diagonals -(d-1) .. d-1
        k = x - y
        down = k == -d or (k != d and reach[k - 1 + d - 1] < reach[k + 1 + d - 1])
        from_k = k + 1 if down else k - 1
        from_x = reach[from_k + d - 1]
        from_y = from_x - from_k
        edge_x = from_x if down else from_x + 1
        while x > edge_x:
            x, y = x - 1, y - 1
            runs.append(("keep", old[x]))
        runs.append(("add", new[from_y]) if down else ("del", old[from_x]))
        x, y = from_x, from_y
    runs.extend(("keep", unit) for unit in reversed(old[:x]))
    return runs[::-1]


def _compare(old: str, new: str) -> tuple[list[Run], bool]:
    """Line the two texts up and compare what is left between, in reading order."""
    search = _Search(SEARCH_STEPS)
    line_up = LINE_UP_UNITS
    runs: list[Run] = []
    pinpointed = True
    # A stack, last item first: a string is text to keep, a gap is still to be compared.
    todo: list[str | _Gap] = [_Gap(_LEVELS[0](old), _LEVELS[0](new), 0)]
    while todo:
        item = todo.pop()
        if isinstance(item, str):
            runs.append(("keep", item))
            continue
        a, b, level = item
        shortest = min(len(a), len(b))
        start = _common(a, b, shortest)
        end = _common(a[::-1], b[::-1], shortest - start)
        if start or end:
            todo.append("".join(a[len(a) - end :]))
            todo.append(_Gap(a[start : len(a) - end], b[start : len(b) - end], level))
            runs.append(("keep", "".join(a[:start])))
            continue
        if not a or not b:  # only removed or only added: found exactly, whatever its size
            runs.extend((("del", "".join(a)), ("add", "".join(b))))
            continue
        line_up -= len(a) + len(b)
        anchors = _anchors(a, b) if line_up >= 0 else []
        if anchors:
            parts: list[str | _Gap] = []
            i = j = 0
            for at_a, at_b in anchors:
                parts += [_Gap(a[i:at_a], b[j:at_b], level), a[at_a]]
                i, j = at_a + 1, at_b + 1
            parts.append(_Gap(a[i:], b[j:], level))
            todo += parts[::-1]
            continue
        gone, came = "".join(a), "".join(b)
        if level + 1 < len(_LEVELS):
            finer = _LEVELS[level + 1]
            todo.append(_Gap(finer(gone), finer(came), level + 1))
            continue
        script = search.script(a, b)
        if script is None:
            runs.extend((("del", gone), ("add", came)))
            pinpointed = pinpointed and max(len(gone), len(came)) <= SHORT_CHARS
        else:
            runs += script
    return runs, pinpointed


def _merged(runs: list[Run]) -> list[Run]:
    """Join neighbours; between two kept stretches all that goes comes first, then what arrives."""
    out: list[Run] = []
    for changed, group in groupby((run for run in runs if run[1]), key=lambda r: r[0] != "keep"):
        stretch = list(group)
        ops: tuple[Op, ...] = ("del", "add") if changed else ("keep",)
        for op in ops:
            if text := "".join(t for o, t in stretch if o == op):
                out.append((op, text))
    return out


def _context(text: str, *, head: bool, tail: bool) -> str:
    """Shorten unchanged text, keeping what touches a change: its start, its end or both."""
    keep_start = CONTEXT_CHARS if head else 0
    keep_end = CONTEXT_CHARS if tail else 0
    if len(text) <= keep_start + keep_end + len(HIDDEN):
        return text
    return text[:keep_start] + HIDDEN + (text[-keep_end:] if keep_end else "")


# A card is read again on every live event, so the last comparisons are kept. The result depends on
# the two texts alone, and nothing changes it after it is made.
@lru_cache(maxsize=64)
def word_diff(before: str, after: str) -> TextDiff:
    """Return what stays, goes and arrives between two texts, in reading order.

    Everything removed or added is there in full. Unchanged text far from any change is replaced
    by a mark. `pinpointed` is False when some long stretch had to be shown as replaced whole.
    """
    runs, pinpointed = _compare(before, after)
    merged = _merged(runs)
    last = len(merged) - 1
    pieces = [
        DiffPiece(op=op, text=_context(text, head=i > 0, tail=i < last) if op == "keep" else text)
        for i, (op, text) in enumerate(merged)
    ]
    return TextDiff(pieces, pinpointed)
