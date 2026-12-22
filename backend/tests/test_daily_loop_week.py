"""A simulated week of captures, accepted notes, spaced reviews and tasks on a fake clock."""

from datetime import datetime
from pathlib import Path
from typing import Any

from tests.fake_clock import FakeClock
from tests.lib_helpers import call, draft_then_done, local_site

from studiolo.kernel import Kernel
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline

FIXTURES = Path(__file__).parent / "fixtures"
SOURCES = {
    "pydantic-ai.html": (FIXTURES / "github" / "pydantic-ai.html", "text/html"),
    "trafilatura.html": (FIXTURES / "github" / "trafilatura.html", "text/html"),
    "studiolo.html": (FIXTURES / "github" / "studiolo.html", "text/html"),
    "twelve-pages.pdf": (FIXTURES / "twelve-pages.pdf", "application/pdf"),
}
# The fixtures captured on each day of the week, in order.
CAPTURE_DAYS = [
    ["pydantic-ai.html", "trafilatura.html"],
    ["studiolo.html", "twelve-pages.pdf"],
    ["pydantic-ai.html"],
    ["trafilatura.html", "studiolo.html"],
    ["twelve-pages.pdf"],
    ["pydantic-ai.html"],
    ["trafilatura.html"],
]


def _task(kernel: Kernel, title: str, due: str | None = None) -> Any:
    payload: dict[str, object] = {"title": title}
    if due is not None:
        payload["due"] = due
    return call(kernel, "board.tasks.create", payload)


def _capture_and_accept(kernel: Kernel, base: str, path: str, title: str) -> str:
    queued = call(kernel, "capture.submit", {"url": f"{base}{path}"})
    pipeline = CapturePipeline(
        kernel, HttpFetcher(allow_private=True), lambda: draft_then_done(title)
    )
    status = pipeline.process(queued.snapshot_id)
    assert status.status == "fetched", status.error
    assert len(status.draft_ids) == 1
    accepted = call(kernel, "library.review.accept", {"id": str(status.draft_ids[0])})
    assert accepted.item.status == "accepted"
    return str(accepted.note.id)


def _due_notes(kernel: Kernel) -> set[str]:
    return {item.title for item in call(kernel, "library.recall.due", {}).items}


def _due_tasks(kernel: Kernel, day: str) -> set[str]:
    listed = call(kernel, "board.tasks.list", {"due_on_or_before": day})
    return {task.title for task in listed.tasks}


def _counts(kernel: Kernel) -> tuple[int, int]:
    counts = call(kernel, "library.week.get")
    return counts.notes_accepted, counts.reviews_finished


def test_a_simulated_week_of_notes_and_tasks(kernel: Kernel) -> None:
    clock = FakeClock(datetime(2026, 12, 1, 9, 0))
    kernel.clock = clock

    pages: dict[str, tuple[str, bytes]] = {}
    captures: list[list[tuple[str, str]]] = [[] for _ in CAPTURE_DAYS]
    number = 0
    for day, fixtures in enumerate(CAPTURE_DAYS):
        for fixture in fixtures:
            number += 1
            path = f"/capture/{number}"
            file, content_type = SOURCES[fixture]
            pages[path] = (content_type, file.read_bytes())
            captures[day].append((path, f"Week note {number:02d}"))
    assert number == 10

    with local_site(pages) as base:
        # Day 1, 2026-12-01
        one = _task(kernel, "Due on day one", "2026-12-01")
        _task(kernel, "Due on day three", "2026-12-03")
        first = _capture_and_accept(kernel, base, *captures[0][0])
        second = _capture_and_accept(kernel, base, *captures[0][1])
        assert _due_notes(kernel) == {"Week note 01", "Week note 02"}
        assert _due_tasks(kernel, "2026-12-01") == {"Due on day one"}
        call(kernel, "library.recall.grade", {"note_id": first, "grade": "good"})
        assert _due_notes(kernel) == {"Week note 02"}
        assert _counts(kernel) == (2, 1)

        # Day 2, 2026-12-02: the first note comes back for its second review.
        clock.advance(days=1)
        assert _due_notes(kernel) == {"Week note 01", "Week note 02"}
        call(kernel, "board.tasks.delete", {"id": str(one.id)})
        _capture_and_accept(kernel, base, *captures[1][0])
        _capture_and_accept(kernel, base, *captures[1][1])
        call(kernel, "library.recall.grade", {"note_id": first, "grade": "good"})
        recalled = call(kernel, "library.recall.grade", {"note_id": second, "grade": "forgot"})
        assert recalled.due_on == "2026-12-03"
        assert _due_notes(kernel) == {"Week note 03", "Week note 04"}
        assert _due_tasks(kernel, "2026-12-02") == set()
        assert _counts(kernel) == (4, 3)

        # Day 3, 2026-12-03
        clock.advance(days=1)
        assert _due_notes(kernel) == {"Week note 02", "Week note 03", "Week note 04"}
        _task(kernel, "Due on day three", "2026-12-03")
        _task(kernel, "Due on day six", "2026-12-06")
        _task(kernel, "Due next week", "2026-12-08")
        _capture_and_accept(kernel, base, *captures[2][0])
        call(kernel, "library.recall.grade", {"note_id": second, "grade": "good"})
        assert _due_notes(kernel) == {"Week note 03", "Week note 04", "Week note 05"}
        assert _due_tasks(kernel, "2026-12-03") == {"Due on day three"}
        assert _counts(kernel) == (5, 4)

        # Day 4, 2026-12-04
        clock.advance(days=1)
        assert _due_notes(kernel) == {
            "Week note 02",
            "Week note 03",
            "Week note 04",
            "Week note 05",
        }
        _capture_and_accept(kernel, base, *captures[3][0])
        _capture_and_accept(kernel, base, *captures[3][1])
        call(kernel, "library.recall.grade", {"note_id": second, "grade": "good"})
        assert _due_notes(kernel) == {
            "Week note 03",
            "Week note 04",
            "Week note 05",
            "Week note 06",
            "Week note 07",
        }
        assert _due_tasks(kernel, "2026-12-04") == {"Due on day three"}
        assert _counts(kernel) == (7, 5)

        # Day 5, 2026-12-05
        clock.advance(days=1)
        _capture_and_accept(kernel, base, *captures[4][0])
        assert _due_notes(kernel) == {
            "Week note 03",
            "Week note 04",
            "Week note 05",
            "Week note 06",
            "Week note 07",
            "Week note 08",
        }
        assert _due_tasks(kernel, "2026-12-05") == {"Due on day three"}
        assert _counts(kernel) == (8, 5)

        # Day 6, 2026-12-06
        clock.advance(days=1)
        _capture_and_accept(kernel, base, *captures[5][0])
        assert _due_notes(kernel) == {
            "Week note 03",
            "Week note 04",
            "Week note 05",
            "Week note 06",
            "Week note 07",
            "Week note 08",
            "Week note 09",
        }
        assert _due_tasks(kernel, "2026-12-06") == {"Due on day three", "Due on day six"}
        assert _counts(kernel) == (9, 5)

        # Day 7, 2026-12-07: the first two notes are scheduled beyond this week.
        clock.advance(days=1)
        _capture_and_accept(kernel, base, *captures[6][0])
        _task(kernel, "Due on day seven", "2026-12-07")
        _task(kernel, "No due date")
        assert _due_notes(kernel) == {
            "Week note 03",
            "Week note 04",
            "Week note 05",
            "Week note 06",
            "Week note 07",
            "Week note 08",
            "Week note 09",
            "Week note 10",
        }
        assert _due_tasks(kernel, "2026-12-07") == {
            "Due on day three",
            "Due on day six",
            "Due on day seven",
        }
        assert _due_tasks(kernel, "2026-12-28") == {
            "Due on day three",
            "Due on day six",
            "Due on day seven",
            "Due next week",
        }
        counts = call(kernel, "library.week.get")
        assert (counts.notes_accepted, counts.reviews_finished) == (10, 5)
