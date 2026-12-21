"""Count the work a text diff does, so scale tests do not depend on wall-clock time."""

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import pytest

from studiolo.kernel import change_preview as engine


class Work:
    """Operations the diff engine performed for one call."""

    def __init__(self) -> None:
        self.search_steps = 0
        self.token_reads = 0
        self.anchor_units = 0
        self.common_units = 0


class _CountedTokens(list[str]):
    """A token list that records every token comparison reads from it."""

    def __init__(self, items: list[str], work: Work) -> None:
        super().__init__(items)
        self._work = work

    def __getitem__(self, index: Any) -> Any:
        if isinstance(index, slice):
            self._work.token_reads += len(range(*index.indices(len(self))))
        else:
            self._work.token_reads += 1
        return super().__getitem__(index)


@contextmanager
def counted_work() -> Iterator[Work]:
    work = Work()
    search = engine._Search.script  # pyright: ignore[reportPrivateUsage]
    anchors = engine._anchors  # pyright: ignore[reportPrivateUsage]
    common = engine._common  # pyright: ignore[reportPrivateUsage]

    def script(self: Any, old: list[str], new: list[str]) -> Any:
        before = self.steps
        try:
            return search(self, _CountedTokens(old, work), _CountedTokens(new, work))
        finally:
            work.search_steps += before - self.steps

    def measured_anchors(old: list[str], new: list[str]) -> list[tuple[int, int]]:
        work.anchor_units += len(old) + len(new)
        return anchors(old, new)  # type: ignore[no-any-return]

    def measured_common(a: Sequence[str], b: Sequence[str], limit: int) -> int:
        work.common_units += min(len(a), len(b), limit)
        return common(a, b, limit)  # type: ignore[no-any-return]

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(engine._Search, "script", script)  # pyright: ignore[reportPrivateUsage]
        patch.setattr(engine, "_anchors", measured_anchors)
        patch.setattr(engine, "_common", measured_common)
        yield work


def assert_bounded(work: Work, size: int) -> None:
    """The search budget and the work that walks the text both stay bounded."""
    assert work.search_steps <= 2 * engine.SEARCH_STEPS
    assert work.token_reads <= 32 * size + 32 * engine.SEARCH_STEPS
    assert work.anchor_units + work.common_units <= 16 * size
