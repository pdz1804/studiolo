"""The run log: each run and each step is saved in its own short transaction as it happens.

A run must never hold a write transaction open while the model thinks, so every call here opens,
writes and commits immediately (and then relays the outbox so the UI sees the step at once).
"""

import csv
import io
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from importlib import metadata
from uuid import UUID

from pydantic_ai.usage import RunUsage
from sqlalchemy import text
from sqlalchemy.orm import Session
from tzlocal import get_localzone

from studiolo.agents.model_prices import charges_by_own_price
from studiolo.agents.profile_store import resolve_profile
from studiolo.agents.profiles import ModelProfile, is_local_profile, uses_shipped_price
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.runs import RunDetail, RunRecord, RunStatus, RunStep
from studiolo.contracts.usage import (
    MAX_USAGE_RANGE_DAYS,
    DearestChat,
    UsageDay,
    UsageExportOutput,
    UsageKindSplit,
    UsageKindTokens,
    UsageModelSplit,
    UsagePeriod,
    UsageReport,
    UsageTotals,
    WorkKind,
)
from studiolo.kernel import Kernel
from studiolo.storage.outbox import enqueue
from studiolo.storage.sqlutil import execute_dml

MAX_DETAIL = 2000
# A tool result is kept whole for the owner up to this many characters (the model sees far less).
MAX_FULL_DETAIL = 1_000_000
# A longer result ends with this, so the owner can tell it was cut.
CUT_MARK = "…(cut)"
# A run still "running" after this long is a crash leftover, not a turn in progress.
STALE_AFTER = timedelta(minutes=10)
_COLUMNS = (
    "id, trigger, status, agent_id, subject, model_profile, steps, input_tokens, "
    "output_tokens, started_at, finished_at, error, provider, model_id, "
    "cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_usd, price_version, is_local"
)


def current_price_version() -> str:
    """Return the bundled `genai-prices` package version used when pricing runs."""
    return metadata.version("genai-prices")


def _clip(value: str | None, limit: int = MAX_DETAIL, mark: str = "…") -> str | None:
    if value is None or len(value) <= limit:
        return value
    return value[: limit - len(mark)] + mark


def start_run(
    kernel: Kernel,
    *,
    trigger: str,
    agent_id: str,
    subject: str,
    model_profile: str,
    profile: ModelProfile | None = None,
    exclusive: bool = False,
    check: Callable[[Session], None] | None = None,
) -> UUID:
    """Create a `running` run row and announce it.

    With `exclusive`, a live run of the same trigger and subject is a CONFLICT (checked in the
    same write transaction, so two requests cannot both pass). `check` runs in that transaction too
    and may raise to refuse the run.
    """
    run_id = new_id()
    with kernel.uow() as uow:
        if exclusive and _has_live_run(uow.session, trigger, subject):
            raise AppError(ErrorCode.CONFLICT, "this chat is already answering: wait for it")
        if check is not None:
            check(uow.session)
        resolved = profile
        if resolved is None and model_profile:
            found = resolve_profile(uow.session, model_profile)
            resolved = None if found is None else found[0]
        is_local = None if resolved is None else int(is_local_profile(resolved))
        uow.session.execute(
            text(
                "INSERT INTO runs (id, trigger, status, agent_id, subject, model_profile, "
                "provider, model_id, is_local, started_at) "
                "VALUES (:i, :t, 'running', :a, :s, :m, :p, :mid, :loc, :c)"
            ),
            {"i": str(run_id), "t": trigger, "a": agent_id, "s": subject, "m": model_profile,
             "p": None if resolved is None else resolved.provider,
             "mid": None if resolved is None else resolved.model,
             "loc": is_local, "c": utc_now_iso()},
        )  # fmt: skip
        enqueue(uow.session, "run.started", {"run_id": str(run_id), "agent": agent_id})
    kernel.bus.relay()
    return run_id


def _has_live_run(session: Session, trigger: str, subject: str) -> bool:
    rows = session.execute(
        text(
            "SELECT started_at FROM runs WHERE trigger = :t AND subject = :s AND status = 'running'"
        ),
        {"t": trigger, "s": subject},
    ).all()
    cutoff = datetime.now(UTC) - STALE_AFTER
    return any(datetime.fromisoformat(str(r[0])) > cutoff for r in rows)


def record_step(
    kernel: Kernel,
    run_id: UUID,
    kind: str,
    name: str | None = None,
    detail: str | None = None,
    full: str | None = None,
    call_id: str | None = None,
) -> int:
    """Append a step (numbered from 1) and bump the run's step counter; returns the number.

    `detail` is kept as a short preview. When `full` is longer than the preview it is kept too
    (up to `MAX_FULL_DETAIL`), so the owner can open the whole result later. `call_id` is the
    model's id for a tool call, on both the call and its result: parallel calls finish in any order.
    """
    with kernel.uow() as uow:
        number = int(
            uow.session.execute(
                text("UPDATE runs SET steps = steps + 1 WHERE id = :i RETURNING steps"),
                {"i": str(run_id)},
            ).scalar_one()
        )
        uow.session.execute(
            text(
                "INSERT INTO run_steps "
                "(run_id, n, kind, name, detail, created_at, full_detail, call_id) "
                "VALUES (:i, :n, :k, :name, :d, :c, :f, :cid)"
            ),
            {"i": str(run_id), "n": number, "k": kind, "name": name, "d": _clip(detail),
             "c": utc_now_iso(),
             "f": _clip(full, MAX_FULL_DETAIL, CUT_MARK) if full and len(full) > MAX_DETAIL
             else None,
             "cid": call_id},
        )  # fmt: skip
        enqueue(uow.session, "run.step", {"run_id": str(run_id), "n": number, "kind": kind})
    kernel.bus.relay()
    return number


def _cost_usd(usage: RunUsage | None, profile: ModelProfile | None) -> float | None:
    """Return `RunUsage.cost` in USD only when the start profile's price applies.

    Local profiles (Ollama or loopback) are never charged, even with an own price. A custom
    address or OpenAI-compatible server needs its own price; shipped prices never apply there.
    """
    if profile is None or is_local_profile(profile):
        return None
    if not (uses_shipped_price(profile) or charges_by_own_price(profile)):
        return None
    if usage is None or usage.cost is None:
        return None
    return float(usage.cost)


def finish_run(
    kernel: Kernel,
    run_id: UUID,
    status: RunStatus,
    *,
    error: str | None = None,
    input_tokens: int = 0,
    output_tokens: int = 0,
    last_request_input_tokens: int | None = None,
    usage: RunUsage | None = None,
    profile: ModelProfile | None = None,
) -> None:
    """Close a run with its outcome, token usage and stored cost (immutable once finished)."""
    in_tok = usage.input_tokens if usage is not None else input_tokens
    out_tok = usage.output_tokens if usage is not None else output_tokens
    cache_read = usage.cache_read_tokens if usage is not None else 0
    cache_write = usage.cache_write_tokens if usage is not None else 0
    reasoning = usage.output_reasoning_tokens if usage is not None else 0
    version = current_price_version()
    changed = False
    with kernel.uow() as uow:
        row = uow.session.execute(
            text("SELECT finished_at FROM runs WHERE id = :i"),
            {"i": str(run_id)},
        ).first()
        if row is None or row[0] is not None:
            return
        cost = _cost_usd(usage, profile)
        is_local = None if profile is None else int(is_local_profile(profile))
        result = execute_dml(
            uow.session,
            "UPDATE runs SET status = :s, error = :e, input_tokens = :a, output_tokens = :b, "
            "last_request_input_tokens = :l, cache_read_tokens = :cr, "
            "cache_write_tokens = :cw, reasoning_tokens = :rt, cost_usd = :cost, "
            "price_version = :pv, provider = COALESCE(provider, :p), "
            "model_id = COALESCE(model_id, :mid), is_local = COALESCE(is_local, :loc), "
            "finished_at = :f WHERE id = :i AND finished_at IS NULL",
            {"s": status.value, "e": _clip(error), "a": in_tok, "b": out_tok,
             "l": last_request_input_tokens, "cr": cache_read, "cw": cache_write,
             "rt": reasoning, "cost": cost, "pv": version,
             "p": None if profile is None else profile.provider,
             "mid": None if profile is None else profile.model,
             "loc": is_local, "f": utc_now_iso(), "i": str(run_id)},
        )  # fmt: skip
        changed = result.rowcount == 1
        if changed:
            enqueue(uow.session, "run.finished", {"run_id": str(run_id), "status": status.value})
    if changed:
        kernel.bus.relay()


def _record(row: tuple[object, ...]) -> RunRecord:
    return RunRecord(
        id=UUID(str(row[0])), trigger=str(row[1]), status=RunStatus(str(row[2])),
        agent_id=None if row[3] is None else str(row[3]),
        subject=None if row[4] is None else str(row[4]),
        model_profile=None if row[5] is None else str(row[5]),
        steps=int(str(row[6])), input_tokens=int(str(row[7])), output_tokens=int(str(row[8])),
        started_at=str(row[9]), finished_at=None if row[10] is None else str(row[10]),
        error=None if row[11] is None else str(row[11]),
        provider=None if row[12] is None else str(row[12]),
        model_id=None if row[13] is None else str(row[13]),
        cache_read_tokens=None if row[14] is None else int(str(row[14])),
        cache_write_tokens=None if row[15] is None else int(str(row[15])),
        reasoning_tokens=None if row[16] is None else int(str(row[16])),
        cost_usd=None if row[17] is None else float(str(row[17])),
        price_version=None if row[18] is None else str(row[18]),
        is_local=None if row[19] is None else bool(row[19]),
    )  # fmt: skip


def list_runs(kernel: Kernel, limit: int) -> list[RunRecord]:
    """Recent runs, newest first."""
    with kernel.uow(write=False) as uow:
        rows = uow.session.execute(
            text(f"SELECT {_COLUMNS} FROM runs ORDER BY started_at DESC, id LIMIT :n"), {"n": limit}
        ).all()
    return [_record(tuple(r)) for r in rows]


def get_run(kernel: Kernel, run_id: UUID, full_step: int | None = None) -> RunDetail:
    """One run with its steps, or NOT_FOUND.

    Each step says whether a longer result was kept (`has_full`); the text itself comes back only
    for `full_step`, so opening a run stays light.
    """
    with kernel.uow(write=False) as uow:
        row = uow.session.execute(
            text(f"SELECT {_COLUMNS} FROM runs WHERE id = :i"), {"i": str(run_id)}
        ).first()
        if row is None:
            raise AppError(ErrorCode.NOT_FOUND, "run not found")
        steps = uow.session.execute(
            text("SELECT n, kind, name, detail, created_at, full_detail IS NOT NULL, "
                 "CASE WHEN n = :n THEN full_detail END, call_id FROM run_steps WHERE run_id = :i "
                 "ORDER BY n"),
            {"i": str(run_id), "n": full_step if full_step is not None else -1},
        ).all()  # fmt: skip
    return RunDetail(
        **_record(tuple(row)).model_dump(),
        step_log=[
            RunStep(
                n=int(r[0]),
                kind=str(r[1]),
                name=r[2],
                detail=r[3],
                created_at=str(r[4]),
                has_full=bool(r[5]),
                full_detail=r[6],
                call_id=r[7],
            )
            for r in steps
        ],
    )


_KIND_BY_TRIGGER: dict[str, WorkKind] = {
    "chat": "chat",
    "chat.summary": "summary",
    "automation": "automation",
    "capture": "capture",
}
_KIND_ORDER: tuple[WorkKind, ...] = ("chat", "automation", "capture", "summary", "other")
DEAREST_CHAT_LIMIT = 10
_USAGE_QUERY = (
    "SELECT r.id, r.trigger, r.subject, r.model_profile, r.input_tokens, r.output_tokens, "
    "r.started_at, r.provider, r.model_id, r.cost_usd, r.price_version, r.is_local, t.title "
    "FROM runs r LEFT JOIN chat_threads t ON t.id = r.subject "
    "WHERE r.finished_at IS NOT NULL ORDER BY r.started_at, r.id"
)


@dataclass(frozen=True)
class _UsageRun:
    """The facts of one finished run needed for usage totals, splits and CSV."""

    run_id: str
    kind: WorkKind
    subject: str | None
    thread_title: str | None
    model_profile: str | None
    provider: str | None
    model_id: str | None
    input_tokens: int
    output_tokens: int
    started_local: datetime
    cost_usd: float | None
    price_version: str | None
    is_local: bool | None


@dataclass
class _Tally:
    """Running sums and cost coverage for one group of finished runs."""

    runs: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    priced_runs: int = 0
    price_unknown_runs: int = 0
    before_cost_tracking_runs: int = 0
    local_runs: int = 0

    def add(self, run: _UsageRun) -> None:
        """Add one finished run to the tally, keeping unknown cost out of the money sum."""
        self.runs += 1
        self.input_tokens += run.input_tokens
        self.output_tokens += run.output_tokens
        if run.cost_usd is not None:
            self.priced_runs += 1
            self.cost_usd += run.cost_usd
        elif run.is_local is True:
            self.local_runs += 1
        elif run.price_version is None:
            self.before_cost_tracking_runs += 1
        else:
            self.price_unknown_runs += 1

    def totals(self) -> UsageTotals:
        """Turn the tally into its public shape; cost stays empty when no run was priced."""
        left_out = self.price_unknown_runs + self.before_cost_tracking_runs
        return UsageTotals(
            runs=self.runs,
            input_tokens=self.input_tokens,
            output_tokens=self.output_tokens,
            tokens=self.input_tokens + self.output_tokens,
            cost_usd=self.cost_usd if self.priced_runs else None,
            priced_runs=self.priced_runs,
            left_out_runs=left_out,
            price_unknown_runs=self.price_unknown_runs,
            before_cost_tracking_runs=self.before_cost_tracking_runs,
            local_runs=self.local_runs,
        )


def _local_now(kernel: Kernel) -> datetime:
    """Return the current local time from the injected clock, aware of its zone."""
    now = kernel.clock()
    if now.tzinfo is None:
        return now.replace(tzinfo=get_localzone())
    return now


def _period_bounds(now: datetime, period: UsagePeriod) -> tuple[datetime, datetime]:
    """Return the half-open local bounds `[start, end)` of the period containing `now`.

    Calendar arithmetic is done on dates, so a day with a daylight-saving change still starts
    at local midnight and lasts until the next local midnight.
    """
    zone: tzinfo = now.tzinfo or UTC
    day = now.date()
    if period == "day":
        start_day, end_day = day, day + timedelta(days=1)
    elif period == "week":
        start_day = day - timedelta(days=day.weekday())  # Monday first
        end_day = start_day + timedelta(days=7)
    elif period == "month":
        start_day = day.replace(day=1)
        end_day = (start_day + timedelta(days=32)).replace(day=1)
    else:
        start_day = day.replace(month=1, day=1)
        end_day = start_day.replace(year=start_day.year + 1)
    return (
        datetime.combine(start_day, time.min, tzinfo=zone),
        datetime.combine(end_day, time.min, tzinfo=zone),
    )


@dataclass(frozen=True)
class _Window:
    """A resolved local date window and the previous window it compares against."""

    period: UsagePeriod | None
    start_day: date
    end_day: date
    previous_start_day: date
    previous_end_day: date

    def bounds(self, zone: tzinfo) -> tuple[datetime, datetime]:
        """Return the half-open local bounds `[start, end)` of this window."""
        return (
            datetime.combine(self.start_day, time.min, tzinfo=zone),
            datetime.combine(self.end_day, time.min, tzinfo=zone),
        )

    def previous_bounds(self, zone: tzinfo) -> tuple[datetime, datetime]:
        """Return the half-open local bounds of the previous window."""
        return (
            datetime.combine(self.previous_start_day, time.min, tzinfo=zone),
            datetime.combine(self.previous_end_day, time.min, tzinfo=zone),
        )


def _resolve_window(
    now: datetime,
    period: UsagePeriod,
    from_date: date | None,
    to_date: date | None,
) -> _Window:
    """Resolve a preset period or an inclusive local date range and its previous window."""
    if from_date is None and to_date is None:
        start, end = _period_bounds(now, period)
        start_day = start.date()
        end_day = end.date()
        if period == "month":
            previous_start_day = (start_day - timedelta(days=1)).replace(day=1)
            previous_end_day = start_day
        elif period == "year":
            previous_start_day = start_day.replace(year=start_day.year - 1)
            previous_end_day = start_day
        else:
            previous_start_day = start_day - timedelta(days=(end_day - start_day).days)
            previous_end_day = start_day
        return _Window(period, start_day, end_day, previous_start_day, previous_end_day)

    first = from_date if from_date is not None else to_date
    last = to_date if to_date is not None else from_date
    assert first is not None
    assert last is not None
    if last < first:
        raise AppError(ErrorCode.INVALID_INPUT, "the end date is before the start date")
    days = (last - first).days + 1
    if days > MAX_USAGE_RANGE_DAYS:
        raise AppError(ErrorCode.INVALID_INPUT, f"choose at most {MAX_USAGE_RANGE_DAYS} days")
    end_ordinal = last.toordinal() + 1
    previous_start_ordinal = first.toordinal() - days
    if end_ordinal > date.max.toordinal() or previous_start_ordinal < date.min.toordinal():
        raise AppError(ErrorCode.INVALID_INPUT, "the date range is outside the calendar bounds")
    return _Window(
        period=None,
        start_day=first,
        end_day=date.fromordinal(end_ordinal),
        previous_start_day=date.fromordinal(previous_start_ordinal),
        previous_end_day=first,
    )


def load_usage_runs(session: Session, zone: tzinfo) -> list[_UsageRun]:
    """Load every finished run with its start converted to the local zone."""
    rows = session.execute(text(_USAGE_QUERY)).all()
    runs: list[_UsageRun] = []
    for row in rows:
        data = tuple(row)
        started = datetime.fromisoformat(str(data[6]))
        if started.tzinfo is None:
            started = started.replace(tzinfo=UTC)
        trigger = str(data[1])
        runs.append(
            _UsageRun(
                run_id=str(data[0]),
                kind=_KIND_BY_TRIGGER.get(trigger, "other"),
                subject=None if data[2] is None else str(data[2]),
                thread_title=None if data[12] is None else str(data[12]),
                model_profile=None if data[3] is None else str(data[3]),
                provider=None if data[7] is None else str(data[7]),
                model_id=None if data[8] is None else str(data[8]),
                input_tokens=int(str(data[4])),
                output_tokens=int(str(data[5])),
                started_local=started.astimezone(zone),
                cost_usd=None if data[9] is None else float(str(data[9])),
                price_version=None if data[10] is None else str(data[10]),
                is_local=None if data[11] is None else bool(int(str(data[11]))),
            )
        )
    return runs


def _load_usage_runs(kernel: Kernel, zone: tzinfo) -> list[_UsageRun]:
    """Load every finished run through a read-only unit of work."""
    with kernel.uow(write=False) as uow:
        return load_usage_runs(uow.session, zone)


def _tally(runs: Iterable[_UsageRun]) -> _Tally:
    """Total a group of finished runs."""
    out = _Tally()
    for run in runs:
        out.add(run)
    return out


def local_now(kernel: Kernel) -> datetime:
    """Return the current local time from the injected clock, aware of its zone."""
    return _local_now(kernel)


def period_bounds(now: datetime, period: UsagePeriod) -> tuple[datetime, datetime]:
    """Return the half-open local bounds `[start, end)` of the period containing `now`."""
    return _period_bounds(now, period)


def tally(runs: Iterable[_UsageRun]) -> UsageTotals:
    """Total a group of finished runs."""
    return _tally(runs).totals()


def period_totals(session: Session, now: datetime, period: UsagePeriod) -> UsageTotals:
    """Total finished runs started in the local period containing `now`."""
    zone: tzinfo = now.tzinfo or UTC
    start, end = _period_bounds(now, period)
    runs = [run for run in load_usage_runs(session, zone) if start <= run.started_local < end]
    return _tally(runs).totals()


def _cost_order(totals: UsageTotals) -> tuple[bool, float, int]:
    """Sort priced groups by cost first (dearest first), then unknown-cost groups by tokens."""
    return (totals.cost_usd is None, -(totals.cost_usd or 0.0), -totals.tokens)


def _daily_series(window: _Window, runs: list[_UsageRun]) -> list[UsageDay]:
    """Build one entry per local day in the window, including days with no runs."""
    by_day: dict[date, list[_UsageRun]] = {}
    for run in runs:
        by_day.setdefault(run.started_local.date(), []).append(run)
    daily: list[UsageDay] = []
    day = window.start_day
    while day < window.end_day:
        group = by_day.get(day, [])
        tokens_by_kind: dict[WorkKind, int] = dict.fromkeys(_KIND_ORDER, 0)
        for run in group:
            tokens_by_kind[run.kind] += run.input_tokens + run.output_tokens
        daily.append(
            UsageDay(
                **_tally(group).totals().model_dump(),
                date=day,
                by_kind=[
                    UsageKindTokens(kind=kind, tokens=tokens_by_kind[kind]) for kind in _KIND_ORDER
                ],
            )
        )
        day += timedelta(days=1)
    return daily


def usage_report(
    kernel: Kernel,
    period: UsagePeriod,
    from_date: date | None = None,
    to_date: date | None = None,
) -> UsageReport:
    """Total finished runs in a local period or date range, split by kind, model and chat."""
    now = _local_now(kernel)
    zone: tzinfo = now.tzinfo or UTC
    window = _resolve_window(now, period, from_date, to_date)
    start, end = window.bounds(zone)
    previous_start, previous_end = window.previous_bounds(zone)
    all_runs = _load_usage_runs(kernel, zone)
    runs = [run for run in all_runs if start <= run.started_local < end]
    previous_runs = [run for run in all_runs if previous_start <= run.started_local < previous_end]

    by_kind_groups: dict[WorkKind, list[_UsageRun]] = {}
    by_model_groups: dict[tuple[str | None, str | None], list[_UsageRun]] = {}
    chat_groups: dict[str, list[_UsageRun]] = {}
    chat_titles: dict[str, str] = {}
    for run in runs:
        by_kind_groups.setdefault(run.kind, []).append(run)
        by_model_groups.setdefault((run.provider, run.model_id), []).append(run)
        if run.kind in ("chat", "summary") and run.subject:
            chat_groups.setdefault(run.subject, []).append(run)
            if run.thread_title is not None:
                chat_titles[run.subject] = run.thread_title

    by_kind = [
        UsageKindSplit(**(_tally(by_kind_groups[kind]).totals().model_dump()), kind=kind)
        for kind in _KIND_ORDER
        if kind in by_kind_groups
    ]
    by_model: list[UsageModelSplit] = []
    for (provider, model_id), group in by_model_groups.items():
        totals = _tally(group).totals()
        profiles = sorted({r.model_profile for r in group if r.model_profile})
        by_model.append(
            UsageModelSplit(
                **totals.model_dump(), provider=provider, model=model_id, profiles=profiles
            )
        )
    by_model.sort(key=lambda split: (*_cost_order(split), split.provider or "", split.model or ""))

    dearest_chats: list[DearestChat] = []
    for thread_id, group in chat_groups.items():
        totals = _tally(group).totals()
        dearest_chats.append(
            DearestChat(
                **totals.model_dump(), thread_id=thread_id, title=chat_titles.get(thread_id)
            )
        )
    dearest_chats.sort(key=lambda chat: (*_cost_order(chat), chat.thread_id))

    return UsageReport(
        period=window.period,
        start=start.isoformat(),
        end=end.isoformat(),
        previous_start=previous_start.isoformat(),
        previous_end=previous_end.isoformat(),
        totals=_tally(runs).totals(),
        previous_totals=_tally(previous_runs).totals(),
        daily=_daily_series(window, runs),
        by_kind=by_kind,
        by_model=by_model,
        dearest_chats=dearest_chats[:DEAREST_CHAT_LIMIT],
        notes_by_writer=[],
    )


def _csv_text(value: str) -> str:
    """Stop spreadsheet apps from evaluating a free-text cell as a formula."""
    return "'" + value if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


def usage_csv(
    kernel: Kernel,
    period: UsagePeriod | None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> UsageExportOutput:
    """Export finished runs as CSV rows: time, kind, model, tokens, cost."""
    now = _local_now(kernel)
    zone: tzinfo = now.tzinfo or UTC
    runs = _load_usage_runs(kernel, zone)
    label = "all"
    filename_suffix = f"-{now.date().isoformat()}"
    if from_date is not None or to_date is not None:
        window = _resolve_window(now, period or "month", from_date, to_date)
        start, end = window.bounds(zone)
        runs = [run for run in runs if start <= run.started_local < end]
        last_day = window.end_day - timedelta(days=1)
        label = f"{window.start_day.isoformat()}-to-{last_day.isoformat()}"
        filename_suffix = ""
    elif period is not None:
        start, end = _period_bounds(now, period)
        runs = [run for run in runs if start <= run.started_local < end]
        label = period
    runs.sort(key=lambda run: (run.started_local, run.run_id))

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["time", "kind", "model", "tokens", "cost"])
    for run in runs:
        writer.writerow(
            [
                run.started_local.isoformat(timespec="milliseconds"),
                _csv_text(run.kind),
                _csv_text(run.model_id or ""),
                run.input_tokens + run.output_tokens,
                "" if run.cost_usd is None else str(run.cost_usd),
            ]
        )
    return UsageExportOutput(
        filename=f"studiolo-usage-{label}{filename_suffix}.csv",
        content=buffer.getvalue(),
        runs=len(runs),
    )
