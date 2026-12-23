"""Usage totals, CSV export, storage sizes and the database backup."""

import csv
import io
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from tests.fake_clock import SAIGON, FakeClock
from tests.lib_helpers import call, dump

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id
from studiolo.contracts.library import DraftOutput
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.storage.reindex import reindex

PRICE_VERSION = "2026.12.0"


def _local(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> datetime:
    """A local time in the test's +07:00 zone."""
    return datetime(year, month, day, hour, minute, tzinfo=SAIGON)


def _utc_iso(moment: datetime) -> str:
    """Store a moment the way `runs.started_at` is stored."""
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _add_thread(kernel: Kernel, title: str, thread_id: str | None = None) -> str:
    """Insert a chat thread so runs can name it as a subject and join its title."""
    tid = thread_id or str(new_id())
    stamp = _utc_iso(_local(2026, 12, 1))
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO chat_threads "
                "(id, title, agent_id, tainted, history_json, created, updated) "
                "VALUES (:id, :title, 'studiolo', 0, '[]', :created, :updated)"
            ),
            {"id": tid, "title": title, "created": stamp, "updated": stamp},
        )
    return tid


def _insert_run(
    kernel: Kernel,
    *,
    run_id: str | None = None,
    trigger: str = "chat",
    subject: str = "thread-1",
    model_profile: str | None = "fast",
    provider: str | None = "google",
    model_id: str | None = "gemini-2.5-flash",
    input_tokens: int = 0,
    output_tokens: int = 0,
    started_at: str,
    cost_usd: float | None = None,
    price_version: str | None = PRICE_VERSION,
    is_local: int | None = 0,
    finished: bool = True,
) -> str:
    """Insert one run row with explicit cost metadata, as the run log would store it."""
    rid = run_id or str(new_id())
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO runs (id, trigger, status, agent_id, subject, model_profile, steps, "
                "input_tokens, output_tokens, started_at, finished_at, provider, model_id, "
                "cost_usd, price_version, is_local) "
                "VALUES (:id, :trigger, :status, 'studiolo', :subject, :profile, 0, :inp, "
                ":out, :started, :finished, :provider, :model, :cost, :version, :local)"
            ),
            {
                "id": rid,
                "trigger": trigger,
                "status": "succeeded" if finished else "running",
                "subject": subject,
                "profile": model_profile,
                "inp": input_tokens,
                "out": output_tokens,
                "started": started_at,
                "finished": started_at if finished else None,
                "provider": provider,
                "model": model_id,
                "cost": cost_usd,
                "version": price_version,
                "local": is_local,
            },
        )
    return rid


def _insert_note(
    kernel: Kernel,
    *,
    title: str,
    created: str,
    author: str | None = "user",
    import_hash: str | None = None,
    deleted_at: str | None = None,
) -> str:
    """Insert one indexed note with its stored writer properties and no vault file."""
    note_id = str(new_id())
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO notes (id, path, title, status, tainted, content_hash, created, "
                "updated, deleted_at) VALUES (:id, :path, :title, 'accepted', 0, 'h', :created, "
                ":created, :deleted)"
            ),
            {
                "id": note_id,
                "path": f"notes/{note_id}.md",
                "title": title,
                "created": created,
                "deleted": deleted_at,
            },
        )
        if author is not None or import_hash is not None:
            uow.session.execute(
                text(
                    "INSERT INTO note_props (note_id, author, import_hash) "
                    "VALUES (:id, :author, :hash)"
                ),
                {"id": note_id, "author": author, "hash": import_hash},
            )
    return note_id


def _assert_totals(
    got: dict[str, Any],
    *,
    runs: int,
    input_tokens: int,
    output_tokens: int,
    cost_usd: float | None,
    priced_runs: int,
    left_out_runs: int = 0,
    price_unknown_runs: int = 0,
    before_cost_tracking_runs: int = 0,
    local_runs: int = 0,
) -> None:
    """Check every counter of one totals block."""
    assert got["runs"] == runs
    assert got["input_tokens"] == input_tokens
    assert got["output_tokens"] == output_tokens
    assert got["tokens"] == input_tokens + output_tokens
    if cost_usd is None:
        assert got["cost_usd"] is None
    else:
        assert got["cost_usd"] == pytest.approx(cost_usd)
    assert got["priced_runs"] == priced_runs
    assert got["left_out_runs"] == left_out_runs
    assert got["price_unknown_runs"] == price_unknown_runs
    assert got["before_cost_tracking_runs"] == before_cost_tracking_runs
    assert got["local_runs"] == local_runs


def _sql_totals(kernel: Kernel, start: datetime, end: datetime) -> tuple[int, int, int, float, int]:
    """Count and sum finished runs in a local period, using SQL over the stored UTC stamps."""
    with kernel.uow(write=False) as uow:
        row = uow.session.execute(
            text(
                "SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), "
                "COALESCE(SUM(cost_usd), 0), COUNT(cost_usd) FROM runs "
                "WHERE finished_at IS NOT NULL AND started_at >= :start AND started_at < :end"
            ),
            {"start": _utc_iso(start), "end": _utc_iso(end)},
        ).one()
    return int(row[0]), int(row[1]), int(row[2]), float(row[3]), int(row[4])


def test_period_totals_equal_sql_sums_grouped_by_local_time(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    runs = [
        ("day-in", 2026, 12, 20, 0, 30, 100, 10, 0.010),
        ("prev-day", 2026, 12, 19, 23, 30, 20, 5, 0.002),
        ("week-in", 2026, 12, 14, 8, 0, 30, 3, 0.003),
        ("prev-week", 2026, 12, 13, 23, 30, 40, 4, 0.004),
        ("month-in", 2026, 12, 1, 0, 15, 50, 5, 0.005),
        ("prev-month", 2026, 11, 30, 23, 45, 60, 6, 0.006),
        ("year-in", 2026, 1, 1, 0, 10, 70, 7, 0.007),
        ("prev-year", 2025, 12, 31, 23, 50, 80, 8, 0.008),
    ]
    for name, y, m, d, hh, mm, inp, out, cost in runs:
        _insert_run(
            kernel,
            run_id=name,
            subject=name,
            input_tokens=inp,
            output_tokens=out,
            started_at=_utc_iso(_local(y, m, d, hh, mm)),
            cost_usd=cost,
        )
    _insert_run(
        kernel,
        run_id="still-running",
        subject="running",
        input_tokens=999,
        output_tokens=1,
        started_at=_utc_iso(_local(2026, 12, 20, 8, 0)),
        cost_usd=0.5,
        finished=False,
    )

    periods = {
        "day": (_local(2026, 12, 20), _local(2026, 12, 21), 1),
        "week": (_local(2026, 12, 14), _local(2026, 12, 21), 3),
        "month": (_local(2026, 12, 1), _local(2027, 1, 1), 5),
        "year": (_local(2026, 1, 1), _local(2027, 1, 1), 7),
    }
    for period, (start, end, expected_runs) in periods.items():
        report = dump(call(kernel, "settings.usage.get", {"period": period}))
        count, inp, out, cost, priced = _sql_totals(kernel, start, end)
        assert count == expected_runs
        assert report["period"] == period
        assert report["start"] == start.isoformat()
        assert report["end"] == end.isoformat()
        _assert_totals(
            report["totals"],
            runs=count,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            priced_runs=priced,
        )

    default = dump(call(kernel, "settings.usage.get"))
    assert default["period"] == "month"
    assert default["totals"]["runs"] == 5


def test_splits_by_kind_and_model_and_dearest_chats(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    first = _add_thread(kernel, "Calculus review")
    second = _add_thread(kernel, "History of Vietnam")
    stamp = _utc_iso(_local(2026, 12, 10, 10, 0))
    _insert_run(
        kernel,
        trigger="chat",
        subject=first,
        model_profile="fast",
        provider="google",
        model_id="gemini-2.5-flash",
        input_tokens=100,
        output_tokens=50,
        started_at=stamp,
        cost_usd=0.010,
    )
    _insert_run(
        kernel,
        trigger="chat.summary",
        subject=first,
        model_profile="fast",
        provider="google",
        model_id="gemini-2.5-flash",
        input_tokens=40,
        output_tokens=10,
        started_at=stamp,
        cost_usd=0.002,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject=second,
        model_profile="deep",
        provider="anthropic",
        model_id="claude-sonnet-4-5",
        input_tokens=300,
        output_tokens=100,
        started_at=stamp,
        cost_usd=0.050,
    )
    _insert_run(
        kernel,
        trigger="automation",
        subject="auto-1",
        model_profile="fast",
        provider="google",
        model_id="gemini-2.5-flash",
        input_tokens=200,
        output_tokens=100,
        started_at=stamp,
        cost_usd=0.030,
    )
    _insert_run(
        kernel,
        trigger="capture",
        subject="snap-1",
        model_profile="cheap",
        provider="openai",
        model_id="gpt-4o-mini",
        input_tokens=60,
        output_tokens=20,
        started_at=stamp,
        cost_usd=0.004,
    )

    report = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    _assert_totals(
        report["totals"],
        runs=5,
        input_tokens=700,
        output_tokens=280,
        cost_usd=0.096,
        priced_runs=5,
    )

    by_kind = {split["kind"]: split for split in report["by_kind"]}
    assert [split["kind"] for split in report["by_kind"]] == [
        "chat",
        "automation",
        "capture",
        "summary",
    ]
    _assert_totals(
        by_kind["chat"],
        runs=2,
        input_tokens=400,
        output_tokens=150,
        cost_usd=0.060,
        priced_runs=2,
    )
    _assert_totals(
        by_kind["automation"],
        runs=1,
        input_tokens=200,
        output_tokens=100,
        cost_usd=0.030,
        priced_runs=1,
    )
    _assert_totals(
        by_kind["capture"],
        runs=1,
        input_tokens=60,
        output_tokens=20,
        cost_usd=0.004,
        priced_runs=1,
    )
    _assert_totals(
        by_kind["summary"],
        runs=1,
        input_tokens=40,
        output_tokens=10,
        cost_usd=0.002,
        priced_runs=1,
    )

    assert [
        (split["provider"], split["model"], split["profiles"]) for split in report["by_model"]
    ] == [
        ("anthropic", "claude-sonnet-4-5", ["deep"]),
        ("google", "gemini-2.5-flash", ["fast"]),
        ("openai", "gpt-4o-mini", ["cheap"]),
    ]
    models = {(split["provider"], split["model"]): split for split in report["by_model"]}
    _assert_totals(
        models[("anthropic", "claude-sonnet-4-5")],
        runs=1,
        input_tokens=300,
        output_tokens=100,
        cost_usd=0.050,
        priced_runs=1,
    )
    _assert_totals(
        models[("google", "gemini-2.5-flash")],
        runs=3,
        input_tokens=340,
        output_tokens=160,
        cost_usd=0.042,
        priced_runs=3,
    )
    _assert_totals(
        models[("openai", "gpt-4o-mini")],
        runs=1,
        input_tokens=60,
        output_tokens=20,
        cost_usd=0.004,
        priced_runs=1,
    )

    dearest = report["dearest_chats"]
    assert [(chat["thread_id"], chat["title"]) for chat in dearest] == [
        (second, "History of Vietnam"),
        (first, "Calculus review"),
    ]
    _assert_totals(
        dearest[0],
        runs=1,
        input_tokens=300,
        output_tokens=100,
        cost_usd=0.050,
        priced_runs=1,
    )
    _assert_totals(
        dearest[1],
        runs=2,
        input_tokens=140,
        output_tokens=60,
        cost_usd=0.012,
        priced_runs=2,
    )


def test_unknown_cost_is_not_zero_and_totals_say_what_is_left_out(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    stamp = _utc_iso(_local(2026, 12, 10, 10, 0))
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-1",
        provider="google",
        model_id="gemini-2.5-flash",
        model_profile="fast",
        input_tokens=10,
        output_tokens=5,
        started_at=stamp,
        cost_usd=0.0125,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-1",
        provider="custom",
        model_id="my-model",
        model_profile="custom",
        input_tokens=100,
        output_tokens=40,
        started_at=stamp,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        trigger="automation",
        subject="auto-1",
        provider=None,
        model_id=None,
        model_profile="old",
        input_tokens=50,
        output_tokens=10,
        started_at=stamp,
        cost_usd=None,
        price_version=None,
        is_local=None,
    )
    _insert_run(
        kernel,
        trigger="capture",
        subject="snap-1",
        provider="ollama",
        model_id="llama3.2",
        model_profile="local",
        input_tokens=30,
        output_tokens=5,
        started_at=stamp,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=1,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-2",
        provider="openai-compatible",
        model_id="qwen",
        model_profile="local",
        input_tokens=20,
        output_tokens=5,
        started_at=stamp,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=1,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-3",
        provider="custom",
        model_id="unpriced",
        model_profile="custom",
        input_tokens=7,
        output_tokens=3,
        started_at=_utc_iso(_local(2026, 11, 15, 10, 0)),
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=0,
    )

    report = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    _assert_totals(
        report["totals"],
        runs=5,
        input_tokens=210,
        output_tokens=65,
        cost_usd=0.0125,
        priced_runs=1,
        left_out_runs=2,
        price_unknown_runs=1,
        before_cost_tracking_runs=1,
        local_runs=2,
    )
    by_kind = {split["kind"]: split for split in report["by_kind"]}
    _assert_totals(
        by_kind["chat"],
        runs=3,
        input_tokens=130,
        output_tokens=50,
        cost_usd=0.0125,
        priced_runs=1,
        left_out_runs=1,
        price_unknown_runs=1,
        local_runs=1,
    )
    _assert_totals(
        by_kind["automation"],
        runs=1,
        input_tokens=50,
        output_tokens=10,
        cost_usd=None,
        priced_runs=0,
        left_out_runs=1,
        before_cost_tracking_runs=1,
    )
    _assert_totals(
        by_kind["capture"],
        runs=1,
        input_tokens=30,
        output_tokens=5,
        cost_usd=None,
        priced_runs=0,
        local_runs=1,
    )
    models = {(split["provider"], split["model"]): split for split in report["by_model"]}
    _assert_totals(
        models[("custom", "my-model")],
        runs=1,
        input_tokens=100,
        output_tokens=40,
        cost_usd=None,
        priced_runs=0,
        left_out_runs=1,
        price_unknown_runs=1,
    )
    _assert_totals(
        models[("ollama", "llama3.2")],
        runs=1,
        input_tokens=30,
        output_tokens=5,
        cost_usd=None,
        priced_runs=0,
        local_runs=1,
    )
    _assert_totals(
        models[("openai-compatible", "qwen")],
        runs=1,
        input_tokens=20,
        output_tokens=5,
        cost_usd=None,
        priced_runs=0,
        local_runs=1,
    )
    _assert_totals(
        models[(None, None)],
        runs=1,
        input_tokens=50,
        output_tokens=10,
        cost_usd=None,
        priced_runs=0,
        left_out_runs=1,
        before_cost_tracking_runs=1,
    )

    kernel.clock = FakeClock(_local(2026, 11, 20, 9, 0))
    unknown_only = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    _assert_totals(
        unknown_only["totals"],
        runs=1,
        input_tokens=7,
        output_tokens=3,
        cost_usd=None,
        priced_runs=0,
        left_out_runs=1,
        price_unknown_runs=1,
    )
    assert unknown_only["by_kind"][0]["cost_usd"] is None


def test_csv_rows_match_runs(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    thread = _add_thread(kernel, "CSV chat")
    _insert_run(
        kernel,
        trigger="automation",
        subject="auto-1",
        provider="openai",
        model_id="gpt-4o-mini",
        model_profile="cheap",
        input_tokens=60,
        output_tokens=20,
        started_at=_utc_iso(_local(2026, 11, 30, 23, 45)),
        cost_usd=0.004,
    )
    _insert_run(
        kernel,
        trigger="capture",
        subject="snap-1",
        provider=None,
        model_id=None,
        model_profile=None,
        input_tokens=50,
        output_tokens=10,
        started_at=_utc_iso(_local(2026, 12, 10, 12, 0)),
        cost_usd=None,
        price_version=None,
        is_local=None,
    )
    _insert_run(
        kernel,
        trigger="chat.summary",
        subject=thread,
        provider="custom",
        model_id="my-model",
        model_profile="custom",
        input_tokens=40,
        output_tokens=10,
        started_at=_utc_iso(_local(2026, 12, 19, 23, 30)),
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject=thread,
        provider="google",
        model_id="gemini-2.5-flash",
        model_profile="fast",
        input_tokens=120,
        output_tokens=30,
        started_at=_utc_iso(_local(2026, 12, 20, 0, 30)),
        cost_usd=0.0125,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject=thread,
        input_tokens=999,
        output_tokens=1,
        started_at=_utc_iso(_local(2026, 12, 20, 8, 0)),
        cost_usd=0.5,
        finished=False,
    )

    exported = call(kernel, "settings.usage.export", {})
    assert exported.filename == "studiolo-usage-all-2026-12-20.csv"
    assert exported.content_type == "text/csv; charset=utf-8"
    assert exported.runs == 4
    rows = list(csv.reader(io.StringIO(exported.content)))
    assert rows[0] == ["time", "kind", "model", "tokens", "cost"]
    assert len(rows) == 5

    with kernel.uow(write=False) as uow:
        db_rows = uow.session.execute(
            text(
                "SELECT trigger, model_id, input_tokens, output_tokens, started_at, cost_usd "
                "FROM runs WHERE finished_at IS NOT NULL ORDER BY started_at, id"
            )
        ).all()
    assert len(db_rows) == exported.runs
    kind_by_trigger = {
        "chat": "chat",
        "chat.summary": "summary",
        "automation": "automation",
        "capture": "capture",
    }
    for row, db_row in zip(rows[1:], db_rows, strict=True):
        trigger, model_id, inp, out, started_at, cost_usd = db_row
        local_time = datetime.fromisoformat(str(started_at)).astimezone(SAIGON)
        assert datetime.fromisoformat(row[0]) == local_time
        assert row[1] == kind_by_trigger[str(trigger)]
        assert row[2] == ("" if model_id is None else str(model_id))
        assert int(row[3]) == int(inp) + int(out)
        if cost_usd is None:
            assert row[4] == ""
        else:
            assert float(row[4]) == pytest.approx(float(cost_usd))

    assert [row[1] for row in rows[1:]] == ["automation", "capture", "summary", "chat"]
    assert [row[4] for row in rows[1:]] == ["0.004", "", "", "0.0125"]

    day_export = call(kernel, "settings.usage.export", {"period": "day"})
    assert day_export.filename == "studiolo-usage-day-2026-12-20.csv"
    assert day_export.runs == 1
    day_rows = list(csv.reader(io.StringIO(day_export.content)))
    assert day_rows[1][1:] == ["chat", "gemini-2.5-flash", "150", "0.0125"]

    month_export = call(kernel, "settings.usage.export", {"period": "month"})
    assert month_export.runs == 3
    assert [row[1] for row in list(csv.reader(io.StringIO(month_export.content)))[1:]] == [
        "capture",
        "summary",
        "chat",
    ]


def test_csv_neutralises_formula_cells(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    hostile = ["=1+1", '=HYPERLINK("http://example.com","x")', "+1", "-1", "@cmd", "\tx", "\rx"]
    plain = 'a,b"c'
    for index, model_id in enumerate([*hostile, plain]):
        _insert_run(
            kernel,
            trigger="chat",
            subject=f"thread-{index}",
            provider="custom",
            model_id=model_id,
            model_profile="custom",
            input_tokens=10,
            output_tokens=5,
            started_at=_utc_iso(_local(2026, 12, 20, 1, index)),
            cost_usd=0.001,
        )

    exported = call(kernel, "settings.usage.export", {})
    rows = list(csv.reader(io.StringIO(exported.content)))
    assert len(rows) == len(hostile) + 2
    for row in rows:
        for cell in row:
            assert not cell.startswith(("=", "+", "-", "@", "\t", "\r")), cell

    models = [row[2] for row in rows[1:]]
    for model_id, cell in zip(hostile, models, strict=False):
        assert cell == "'" + model_id
    assert models[-1] == plain


def test_period_totals_follow_local_day_across_dst(kernel: Kernel) -> None:
    zone = ZoneInfo("America/New_York")
    cases = [
        ("spring", datetime(2026, 3, 8, 12, 0, tzinfo=zone)),
        ("fall", datetime(2026, 11, 1, 12, 0, tzinfo=zone)),
    ]
    for name, now in cases:
        kernel.clock = FakeClock(now)
        day = now.date()
        prev_day = day - timedelta(days=1)
        next_day = day + timedelta(days=1)
        month_prev = day.replace(day=1) - timedelta(days=1)
        month_next = (day.replace(day=28) + timedelta(days=4)).replace(day=1)
        runs = [
            (f"{name}-prev-day", prev_day, 23, 30, 20, 5, 0.002),
            (f"{name}-day-early", day, 0, 30, 100, 10, 0.010),
            (f"{name}-day-late", day, 12, 30, 30, 3, 0.003),
            (f"{name}-next-day", next_day, 0, 30, 40, 4, 0.004),
            (f"{name}-month-prev", month_prev, 23, 30, 50, 5, 0.005),
            (f"{name}-month-next", month_next, 0, 30, 60, 6, 0.006),
        ]
        for run_id, run_day, hh, mm, inp, out, cost in runs:
            local = datetime.combine(run_day, time(hh, mm), tzinfo=zone)
            _insert_run(
                kernel,
                run_id=run_id,
                subject=run_id,
                input_tokens=inp,
                output_tokens=out,
                started_at=_utc_iso(local),
                cost_usd=cost,
            )

        day_report = dump(call(kernel, "settings.usage.get", {"period": "day"}))
        day_start = datetime.combine(day, time.min, tzinfo=zone)
        day_end = datetime.combine(next_day, time.min, tzinfo=zone)
        assert day_report["start"] == day_start.isoformat()
        assert day_report["end"] == day_end.isoformat()
        assert day_start.utcoffset() != day_end.utcoffset()
        count, inp, out, cost, priced = _sql_totals(kernel, day_start, day_end)
        assert count == 2
        _assert_totals(
            day_report["totals"],
            runs=count,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            priced_runs=priced,
        )

        month_report = dump(call(kernel, "settings.usage.get", {"period": "month"}))
        month_start = datetime.combine(day.replace(day=1), time.min, tzinfo=zone)
        next_month = datetime.combine(month_next, time.min, tzinfo=zone)
        assert month_report["start"] == month_start.isoformat()
        assert month_report["end"] == next_month.isoformat()
        assert month_start.utcoffset() != next_month.utcoffset()
        count, inp, out, cost, priced = _sql_totals(kernel, month_start, next_month)
        assert count == (4 if name == "spring" else 3)
        _assert_totals(
            month_report["totals"],
            runs=count,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            priced_runs=priced,
        )

        week_report = dump(call(kernel, "settings.usage.get", {"period": "week"}))
        week_start = datetime.fromisoformat(week_report["start"])
        week_end = datetime.fromisoformat(week_report["end"])
        assert week_start.date().weekday() == 0
        assert (week_end.date() - week_start.date()).days == 7
        count, inp, out, cost, priced = _sql_totals(kernel, week_start, week_end)
        _assert_totals(
            week_report["totals"],
            runs=count,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            priced_runs=priced,
        )


def test_new_notes_are_counted_by_writer_through_write_paths(kernel: Kernel) -> None:
    owner = call(kernel, "library.notes.create", {"title": "Owner", "body": "Mine."})
    assert owner.author == "user"

    for actor, title in (("mcp", "MCP note"), ("cli-agent", "CLI agent note")):
        held = invoke(
            kernel,
            "library.notes.create",
            {"title": title, "body": f"From {actor}."},
            CallerContext(surface=Surface.MCP, actor=actor),
        )
        assert held.approval is not None and held.output is None
        call(
            kernel,
            "approvals.decide",
            {"approval_id": held.approval.approval_id, "decision": "approve"},
        )

    run_id = new_id()
    drafted = invoke(
        kernel,
        "library.draft",
        {"title": "Agent note", "body": "Drafted."},
        CallerContext(surface=Surface.AGENT, actor="agent:distiller", tainted=True, run_id=run_id),
    ).output
    assert isinstance(drafted, DraftOutput)
    call(kernel, "library.review.accept", {"id": str(drafted.review_id)})

    imported = call(
        kernel,
        "library.import",
        {"files": [{"path": "imported.md", "content": "# Imported\n\nA folder note."}]},
    )
    assert len(imported.imported) == 1

    kernel.clock = FakeClock(datetime.now(UTC))
    month = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert month["notes_by_writer"] == [
        {"writer": "owner", "notes": 1},
        {"writer": "app_agent", "notes": 1},
        {"writer": "outside_agent", "notes": 2},
        {"writer": "import", "notes": 1},
    ]


def test_notes_with_missing_or_unrecognised_writer_are_unknown_and_trashed_skip(
    kernel: Kernel,
) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    _insert_note(
        kernel, title="Prev month", created=_utc_iso(_local(2026, 11, 30, 23)), author="someone"
    )
    _insert_note(kernel, title="No props", created=_utc_iso(_local(2026, 12, 10)), author=None)
    _insert_note(
        kernel, title="Other author", created=_utc_iso(_local(2026, 12, 11)), author="someone"
    )
    _insert_note(
        kernel,
        title="Trashed",
        created=_utc_iso(_local(2026, 12, 12)),
        deleted_at=_utc_iso(_local(2026, 12, 13)),
    )

    month = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert month["notes_by_writer"] == [{"writer": "unknown", "notes": 2}]

    kernel.clock = FakeClock(_local(2027, 1, 2, 9, 0))
    empty = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert empty["notes_by_writer"] == []


def test_a_naive_created_value_is_read_in_the_local_period(kernel: Kernel) -> None:
    zone = ZoneInfo("America/New_York")
    path = kernel.vault.root / "notes" / "old.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        f"---\nid: {new_id()}\ntitle: Old\nstatus: accepted\ncreated: 2026-02-01\n"
        "author: user\n---\nOld body.\n",
        encoding="utf-8",
    )
    with kernel.uow() as uow:
        reindex(kernel.vault, uow)
    with kernel.uow(write=False) as uow:
        assert uow.session.execute(text("SELECT created FROM notes")).scalar_one() == "2026-02-01"

    kernel.clock = FakeClock(datetime(2026, 2, 10, 9, 0, tzinfo=zone))
    february = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert february["notes_by_writer"] == [{"writer": "owner", "notes": 1}]

    kernel.clock = FakeClock(datetime(2026, 1, 31, 9, 0, tzinfo=zone))
    january = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert january["notes_by_writer"] == []


def test_storage_sizes_and_backup(kernel: Kernel) -> None:
    home = kernel.home
    first_note = home.vault_dir / "alpha.md"
    first_note.write_text("# Alpha\n", encoding="utf-8")
    nested = home.vault_dir / "topics"
    nested.mkdir()
    second_note = nested / "beta.md"
    second_note.write_text("# Beta\n\nMore text.\n", encoding="utf-8")
    expected_vault_bytes = len(first_note.read_bytes()) + len(second_note.read_bytes())

    first_thread = _add_thread(kernel, "Files one")
    second_thread = _add_thread(kernel, "Files two")
    attachment_rows = [
        (new_id(), first_thread, "a.txt", b"abc"),
        (new_id(), first_thread, "b.bin", b"12345"),
        (new_id(), second_thread, "c.png", b"x"),
    ]
    stamp = _utc_iso(_local(2026, 12, 10))
    for file_id, thread_id, name, data in attachment_rows:
        (home.attachments_dir / str(file_id)).write_bytes(data)
        with kernel.uow() as uow:
            uow.session.execute(
                text(
                    "INSERT INTO chat_files "
                    "(id, thread_id, name, media_type, size_bytes, created) "
                    "VALUES (:id, :thread, :name, 'application/octet-stream', :size, :created)"
                ),
                {
                    "id": str(file_id),
                    "thread": thread_id,
                    "name": name,
                    "size": len(data),
                    "created": stamp,
                },
            )

    with kernel.uow() as uow:
        for index in range(40):
            uow.session.execute(
                text(
                    "INSERT INTO runs (id, trigger, status, started_at, error) "
                    "VALUES (:id, 'chat', 'failed', :started, :error)"
                ),
                {
                    "id": str(new_id()),
                    "started": stamp,
                    "error": "x" * 4000 + str(index),
                },
            )
    wal = home.db_path.with_name(home.db_path.name + "-wal")
    assert wal.is_file()
    assert wal.stat().st_size > 0
    database_files = [
        home.db_path,
        wal,
        home.db_path.with_name(home.db_path.name + "-shm"),
    ]
    expected_database_bytes = sum(p.stat().st_size for p in database_files if p.is_file())

    storage = call(kernel, "settings.storage.get", {})
    assert storage.vault_notes == 2
    assert storage.vault_bytes == expected_vault_bytes
    assert storage.attachments_files == 3
    assert storage.attachment_chats == 2
    assert storage.attachments_bytes == 9
    assert storage.database_bytes == expected_database_bytes
    assert storage.database_bytes > home.db_path.stat().st_size

    backup = call(kernel, "settings.storage.backup", {})
    backup_path = Path(backup.path)
    assert backup_path.is_file()
    assert backup_path.parent == home.backups_dir
    assert backup.filename == backup_path.name
    assert backup.filename.startswith("studiolo-")
    assert backup.filename.endswith("-manual.db")
    assert backup.size_bytes == backup_path.stat().st_size
    assert backup.size_bytes > home.db_path.stat().st_size
    assert backup.size_bytes <= storage.database_bytes

    with closing(sqlite3.connect(backup_path)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chat_threads").fetchone() == (2,)
    with closing(sqlite3.connect(home.db_path)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chat_threads").fetchone() == (2,)
    assert list(home.backups_dir.glob("studiolo-*.db")) == [backup_path]


def test_date_range_daily_series_and_local_day_boundaries(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    runs = [
        ("before", 9, 23, 59, 50, 5, 0.005),
        ("first", 10, 0, 0, 100, 10, 0.010),
        ("last", 12, 23, 59, 30, 3, 0.003),
        ("after", 13, 0, 0, 80, 8, 0.008),
    ]
    for run_id, day, hh, mm, inp, out, cost in runs:
        _insert_run(
            kernel,
            run_id=run_id,
            subject=run_id,
            input_tokens=inp,
            output_tokens=out,
            started_at=_utc_iso(_local(2026, 12, day, hh, mm)),
            cost_usd=cost,
        )
    _insert_note(
        kernel,
        title="First day",
        created=_utc_iso(_local(2026, 12, 10, 0, 1)),
        author="user",
    )
    _insert_note(
        kernel,
        title="Middle day",
        created=_utc_iso(_local(2026, 12, 11, 23, 59)),
        author=None,
    )
    _insert_note(
        kernel,
        title="Last day",
        created=_utc_iso(_local(2026, 12, 12, 12, 0)),
        author=None,
        import_hash="hash",
    )
    _insert_note(
        kernel,
        title="Before",
        created=_utc_iso(_local(2026, 12, 9, 23, 59)),
        author="user",
    )
    _insert_note(
        kernel,
        title="After",
        created=_utc_iso(_local(2026, 12, 13, 0, 0)),
        author="user",
    )
    _insert_note(
        kernel,
        title="Previous",
        created=_utc_iso(_local(2026, 12, 8, 12, 0)),
        author="user",
    )
    _insert_note(
        kernel,
        title="Trashed",
        created=_utc_iso(_local(2026, 12, 11, 12, 0)),
        author="user",
        deleted_at=_utc_iso(_local(2026, 12, 12)),
    )

    report = dump(call(kernel, "settings.usage.get", {"from": "2026-12-10", "to": "2026-12-12"}))
    assert report["period"] is None
    assert report["start"] == _local(2026, 12, 10).isoformat()
    assert report["end"] == _local(2026, 12, 13).isoformat()
    assert report["previous_start"] == _local(2026, 12, 7).isoformat()
    assert report["previous_end"] == _local(2026, 12, 10).isoformat()
    _assert_totals(
        report["totals"],
        runs=2,
        input_tokens=130,
        output_tokens=13,
        cost_usd=0.013,
        priced_runs=2,
    )
    _assert_totals(
        report["previous_totals"],
        runs=1,
        input_tokens=50,
        output_tokens=5,
        cost_usd=0.005,
        priced_runs=1,
    )
    assert [day["date"] for day in report["daily"]] == [
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
    ]
    _assert_totals(
        report["daily"][0],
        runs=1,
        input_tokens=100,
        output_tokens=10,
        cost_usd=0.010,
        priced_runs=1,
    )
    assert report["daily"][0]["new_notes"] == 1
    assert report["daily"][0]["by_kind"] == [
        {"kind": "chat", "tokens": 110},
        {"kind": "automation", "tokens": 0},
        {"kind": "capture", "tokens": 0},
        {"kind": "summary", "tokens": 0},
        {"kind": "other", "tokens": 0},
    ]
    _assert_totals(
        report["daily"][1],
        runs=0,
        input_tokens=0,
        output_tokens=0,
        cost_usd=None,
        priced_runs=0,
    )
    assert report["daily"][1]["new_notes"] == 1
    assert report["daily"][1]["by_kind"] == [
        {"kind": "chat", "tokens": 0},
        {"kind": "automation", "tokens": 0},
        {"kind": "capture", "tokens": 0},
        {"kind": "summary", "tokens": 0},
        {"kind": "other", "tokens": 0},
    ]
    _assert_totals(
        report["daily"][2],
        runs=1,
        input_tokens=30,
        output_tokens=3,
        cost_usd=0.003,
        priced_runs=1,
    )
    assert report["daily"][2]["new_notes"] == 1
    assert report["notes_by_writer"] == [
        {"writer": "owner", "notes": 1},
        {"writer": "import", "notes": 1},
        {"writer": "unknown", "notes": 1},
    ]
    assert report["previous_new_notes"] == 2


def test_range_daily_unknown_prices_and_previous_totals(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    day10 = _utc_iso(_local(2026, 12, 10, 12, 0))
    day11 = _utc_iso(_local(2026, 12, 11, 12, 0))
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-1",
        provider="google",
        model_id="gemini-2.5-flash",
        model_profile="fast",
        input_tokens=10,
        output_tokens=5,
        started_at=day10,
        cost_usd=0.0125,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        trigger="capture",
        subject="snap-1",
        provider="custom",
        model_id="my-model",
        model_profile="custom",
        input_tokens=100,
        output_tokens=40,
        started_at=day10,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        trigger="automation",
        subject="auto-1",
        provider="ollama",
        model_id="llama3.2",
        model_profile="local",
        input_tokens=30,
        output_tokens=5,
        started_at=day10,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=1,
    )
    _insert_run(
        kernel,
        trigger="chat.summary",
        subject="thread-1",
        provider=None,
        model_id=None,
        model_profile="old",
        input_tokens=50,
        output_tokens=10,
        started_at=day10,
        cost_usd=None,
        price_version=None,
        is_local=None,
    )
    _insert_run(
        kernel,
        trigger="chat",
        subject="thread-2",
        provider="custom",
        model_id="unpriced",
        model_profile="custom",
        input_tokens=7,
        output_tokens=3,
        started_at=day11,
        cost_usd=None,
        price_version=PRICE_VERSION,
        is_local=0,
    )
    _insert_run(
        kernel,
        run_id="previous-in",
        subject="previous-in",
        input_tokens=20,
        output_tokens=5,
        started_at=_utc_iso(_local(2026, 12, 8, 0, 0)),
        cost_usd=0.01,
    )
    _insert_run(
        kernel,
        run_id="previous-out",
        subject="previous-out",
        input_tokens=999,
        output_tokens=1,
        started_at=_utc_iso(_local(2026, 12, 7, 23, 59)),
        cost_usd=9.0,
    )

    report = dump(call(kernel, "settings.usage.get", {"from": "2026-12-10", "to": "2026-12-11"}))
    assert report["previous_start"] == _local(2026, 12, 8).isoformat()
    assert report["previous_end"] == _local(2026, 12, 10).isoformat()
    _assert_totals(
        report["totals"],
        runs=5,
        input_tokens=197,
        output_tokens=63,
        cost_usd=0.0125,
        priced_runs=1,
        left_out_runs=3,
        price_unknown_runs=2,
        before_cost_tracking_runs=1,
        local_runs=1,
    )
    first = report["daily"][0]
    _assert_totals(
        first,
        runs=4,
        input_tokens=190,
        output_tokens=60,
        cost_usd=0.0125,
        priced_runs=1,
        left_out_runs=2,
        price_unknown_runs=1,
        before_cost_tracking_runs=1,
        local_runs=1,
    )
    assert {item["kind"]: item["tokens"] for item in first["by_kind"]} == {
        "chat": 15,
        "automation": 35,
        "capture": 140,
        "summary": 60,
        "other": 0,
    }
    second = report["daily"][1]
    _assert_totals(
        second,
        runs=1,
        input_tokens=7,
        output_tokens=3,
        cost_usd=None,
        priced_runs=0,
        left_out_runs=1,
        price_unknown_runs=1,
    )
    assert {item["kind"]: item["tokens"] for item in second["by_kind"]}["chat"] == 10
    _assert_totals(
        report["previous_totals"],
        runs=1,
        input_tokens=20,
        output_tokens=5,
        cost_usd=0.01,
        priced_runs=1,
    )


def test_single_day_range_and_csv_export(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    for run_id, day, hh, mm, inp, out, cost in (
        ("prev", 18, 12, 0, 10, 2, 0.001),
        ("early", 19, 0, 0, 100, 10, 0.010),
        ("late", 19, 23, 59, 20, 2, 0.002),
        ("next", 20, 0, 0, 300, 30, 0.030),
    ):
        _insert_run(
            kernel,
            run_id=run_id,
            subject=run_id,
            input_tokens=inp,
            output_tokens=out,
            started_at=_utc_iso(_local(2026, 12, day, hh, mm)),
            cost_usd=cost,
        )

    report = dump(call(kernel, "settings.usage.get", {"from": "2026-12-19", "to": "2026-12-19"}))
    assert report["period"] is None
    assert report["start"] == _local(2026, 12, 19).isoformat()
    assert report["end"] == _local(2026, 12, 20).isoformat()
    assert report["previous_start"] == _local(2026, 12, 18).isoformat()
    assert report["previous_end"] == _local(2026, 12, 19).isoformat()
    assert [day["date"] for day in report["daily"]] == ["2026-12-19"]
    _assert_totals(
        report["totals"],
        runs=2,
        input_tokens=120,
        output_tokens=12,
        cost_usd=0.012,
        priced_runs=2,
    )
    _assert_totals(
        report["previous_totals"],
        runs=1,
        input_tokens=10,
        output_tokens=2,
        cost_usd=0.001,
        priced_runs=1,
    )

    one_sided = dump(call(kernel, "settings.usage.get", {"from": "2026-12-19"}))
    assert [day["date"] for day in one_sided["daily"]] == ["2026-12-19"]

    exported = call(kernel, "settings.usage.export", {"from": "2026-12-19", "to": "2026-12-19"})
    assert exported.filename == "studiolo-usage-2026-12-19-to-2026-12-19.csv"
    assert exported.runs == 2
    rows = list(csv.reader(io.StringIO(exported.content)))
    assert len(rows) == 3
    assert [row[4] for row in rows[1:]] == ["0.01", "0.002"]
    assert [datetime.fromisoformat(row[0]).date().isoformat() for row in rows[1:]] == [
        "2026-12-19",
        "2026-12-19",
    ]
    one_sided_export = call(kernel, "settings.usage.export", {"to": "2026-12-19"})
    assert one_sided_export.runs == 2
    assert one_sided_export.filename == "studiolo-usage-2026-12-19-to-2026-12-19.csv"


def test_range_refuses_reversed_and_overlong_span(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    for action, payload in (
        ("settings.usage.get", {"from": "2026-12-20", "to": "2026-12-19"}),
        ("settings.usage.export", {"from": "2026-12-20", "to": "2026-12-19"}),
        ("settings.usage.get", {"from": "2025-12-30", "to": "2026-12-31"}),
        ("settings.usage.export", {"from": "2025-12-30", "to": "2026-12-31"}),
        ("settings.usage.get", {"from": "9999-12-31"}),
        ("settings.usage.export", {"from": "9999-12-31"}),
        ("settings.usage.get", {"from": "0001-01-01"}),
        ("settings.usage.export", {"from": "0001-01-01"}),
    ):
        with pytest.raises(AppError) as err:
            call(kernel, action, payload)
        assert err.value.code is ErrorCode.INVALID_INPUT

    longest = dump(call(kernel, "settings.usage.get", {"from": "2025-12-31", "to": "2026-12-31"}))
    assert len(longest["daily"]) == 366
    assert longest["daily"][0]["date"] == "2025-12-31"
    assert longest["daily"][-1]["date"] == "2026-12-31"


def test_preset_period_includes_daily_series_and_previous_totals(kernel: Kernel) -> None:
    kernel.clock = FakeClock(_local(2026, 12, 20, 9, 0))
    _insert_run(
        kernel,
        run_id="month-in",
        subject="month-in",
        input_tokens=50,
        output_tokens=5,
        started_at=_utc_iso(_local(2026, 12, 1, 0, 15)),
        cost_usd=0.005,
    )
    _insert_run(
        kernel,
        run_id="prev-month",
        subject="prev-month",
        input_tokens=60,
        output_tokens=6,
        started_at=_utc_iso(_local(2026, 11, 30, 23, 45)),
        cost_usd=0.006,
    )

    report = dump(call(kernel, "settings.usage.get", {"period": "month"}))
    assert report["period"] == "month"
    assert report["start"] == _local(2026, 12, 1).isoformat()
    assert report["end"] == _local(2027, 1, 1).isoformat()
    assert report["previous_start"] == _local(2026, 11, 1).isoformat()
    assert report["previous_end"] == _local(2026, 12, 1).isoformat()
    assert len(report["daily"]) == 31
    assert report["daily"][0]["date"] == "2026-12-01"
    assert report["daily"][0]["runs"] == 1
    assert report["daily"][1]["runs"] == 0
    assert report["daily"][1]["cost_usd"] is None
    _assert_totals(
        report["previous_totals"],
        runs=1,
        input_tokens=60,
        output_tokens=6,
        cost_usd=0.006,
        priced_runs=1,
    )


def test_range_day_follows_local_boundaries_across_dst(kernel: Kernel) -> None:
    zone = ZoneInfo("America/New_York")
    kernel.clock = FakeClock(datetime(2026, 3, 8, 12, 0, tzinfo=zone))
    for run_id, moment, inp, out, cost in (
        ("before", datetime(2026, 3, 7, 23, 30, tzinfo=zone), 10, 1, 0.001),
        ("early", datetime(2026, 3, 8, 0, 30, tzinfo=zone), 20, 2, 0.002),
        ("late", datetime(2026, 3, 8, 23, 30, tzinfo=zone), 30, 3, 0.003),
        ("after", datetime(2026, 3, 9, 0, 30, tzinfo=zone), 40, 4, 0.004),
    ):
        _insert_run(
            kernel,
            run_id=run_id,
            subject=run_id,
            input_tokens=inp,
            output_tokens=out,
            started_at=_utc_iso(moment),
            cost_usd=cost,
        )

    report = dump(call(kernel, "settings.usage.get", {"from": "2026-03-08", "to": "2026-03-08"}))
    start = datetime(2026, 3, 8, 0, 0, tzinfo=zone)
    end = datetime(2026, 3, 9, 0, 0, tzinfo=zone)
    assert report["start"] == start.isoformat()
    assert report["end"] == end.isoformat()
    assert start.utcoffset() != end.utcoffset()
    _assert_totals(
        report["totals"],
        runs=2,
        input_tokens=50,
        output_tokens=5,
        cost_usd=0.005,
        priced_runs=2,
    )
    assert [day["date"] for day in report["daily"]] == ["2026-03-08"]
    _assert_totals(
        report["daily"][0],
        runs=2,
        input_tokens=50,
        output_tokens=5,
        cost_usd=0.005,
        priced_runs=2,
    )
    _assert_totals(
        report["previous_totals"],
        runs=1,
        input_tokens=10,
        output_tokens=1,
        cost_usd=0.001,
        priced_runs=1,
    )


def test_usage_and_storage_actions_are_ui_and_cli_only(kernel: Kernel) -> None:
    expected = {
        "settings.usage.get": Permission.READ,
        "settings.usage.export": Permission.READ,
        "settings.storage.get": Permission.READ,
        "settings.storage.backup": Permission.WRITE,
    }
    for name, permission in expected.items():
        spec = kernel.registry.get(name)
        assert spec.permission is permission
        assert spec.surfaces == frozenset({Surface.UI, Surface.CLI})
    agent_names = [spec.name for spec in kernel.registry.for_surface(Surface.AGENT)]
    assert not any(
        name.startswith(("settings.usage.", "settings.storage.")) for name in agent_names
    )


def test_usage_and_storage_actions_over_http(client: TestClient) -> None:
    read = client.post("/api/actions/settings.usage.get", json={})
    assert read.status_code == 200
    body = read.json()
    assert body["period"] == "month"
    assert body["totals"]["runs"] == 0
    assert body["totals"]["cost_usd"] is None
    assert body["notes_by_writer"] == []

    exported = client.post("/api/actions/settings.usage.export", json={})
    assert exported.status_code == 200
    assert exported.json()["runs"] == 0

    storage = client.post("/api/actions/settings.storage.get", json={})
    assert storage.status_code == 200
    assert storage.json()["database_bytes"] > 0

    backup = client.post("/api/actions/settings.storage.backup", json={})
    assert backup.status_code == 200
    assert Path(backup.json()["path"]).is_file()
