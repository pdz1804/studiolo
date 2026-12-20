"""The monthly budget: its setting, this local month's use and the rest-of-month allowance.

The budget is either a dollar limit or a token limit. A money budget only counts runs with a
stored cost; runs with an unknown cost are reported and only a token budget counts them. The
allowance is stored with the local month it was given for, so it resets itself on the first day
of the next local month.
"""

import json
import logging
from datetime import datetime
from typing import cast

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import run_store
from studiolo.contracts.budget import BudgetLevel, BudgetSettings, BudgetStatus
from studiolo.contracts.ids import utc_now_iso

log = logging.getLogger(__name__)
BUDGET_KEY = "settings.budget"
ALLOW_KEY = "settings.budget_allowance"
BUDGET_EVENT = "settings.budget_changed"
WARN_AT = 0.8


def month_key(now: datetime) -> str:
    """Return the local calendar month of `now`, as YYYY-MM."""
    return f"{now.year:04d}-{now.month:02d}"


def load(session: Session) -> BudgetSettings:
    """Read the monthly budget, or the off default when none or an unreadable row is stored."""
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": BUDGET_KEY}
    ).scalar_one_or_none()
    if raw is None:
        return BudgetSettings()
    try:
        stored = json.loads(str(raw))
        if not isinstance(stored, dict):
            raise ValueError("the saved budget is not an object")
        return BudgetSettings.model_validate(stored)
    except ValueError:
        log.warning("the saved budget could not be read; using the off default")
        return BudgetSettings()


def save(session: Session, data: BudgetSettings) -> None:
    """Store the monthly budget in the caller's transaction."""
    session.execute(
        text(
            "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
            "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
            "updated = excluded.updated"
        ),
        {"key": BUDGET_KEY, "value": data.model_dump_json(), "now": utc_now_iso()},
    )


def allowance_month(session: Session) -> str | None:
    """Return the local month the owner allowed, as YYYY-MM, or None."""
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": ALLOW_KEY}
    ).scalar_one_or_none()
    if raw is None:
        return None
    try:
        stored: object = json.loads(str(raw))
    except ValueError:
        return None
    if not isinstance(stored, dict):
        return None
    month = cast("dict[str, object]", stored).get("month")
    return month if isinstance(month, str) else None


def allowance_active(session: Session, now: datetime) -> bool:
    """Whether the rest of this local month is allowed; an older month no longer counts."""
    return allowance_month(session) == month_key(now)


def set_allowance(session: Session, now: datetime, allowed: bool) -> None:
    """Allow the rest of this local month, or clear the allowance."""
    if not allowed:
        session.execute(text("DELETE FROM app_settings WHERE key = :key"), {"key": ALLOW_KEY})
        return
    session.execute(
        text(
            "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
            "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
            "updated = excluded.updated"
        ),
        {
            "key": ALLOW_KEY,
            "value": json.dumps({"month": month_key(now)}),
            "now": utc_now_iso(),
        },
    )


def _level(kind: str, value: float | None, limit: float) -> BudgetLevel:
    if limit <= 0 or value is None:
        return "ok"
    if value >= limit:
        return "reached"
    if value >= limit * WARN_AT:
        return "warning"
    return "ok"


def status(session: Session, now: datetime) -> BudgetStatus:
    """Return this local month's use against the budget, with unknown cost kept out of money."""
    settings = load(session)
    start, end = run_store.period_bounds(now, "month")
    totals = run_store.period_totals(session, now, "month")
    limit = float(settings.limit)
    used_usd = totals.cost_usd if settings.kind == "money" else None
    value = totals.cost_usd if settings.kind == "money" else float(totals.tokens)
    percent = None if limit <= 0 or value is None else value / limit * 100.0
    note = None
    if settings.kind == "money" and totals.left_out_runs:
        note = (
            f"Money budget cannot count {totals.left_out_runs} run"
            f"{'s' if totals.left_out_runs != 1 else ''} with unknown cost; "
            "a token budget counts them."
        )
    return BudgetStatus(
        kind=settings.kind,
        limit=limit,
        level=_level(settings.kind, value, limit),
        used_usd=used_usd,
        used_tokens=totals.tokens,
        percent=percent,
        priced_runs=totals.priced_runs,
        left_out_runs=totals.left_out_runs,
        price_unknown_runs=totals.price_unknown_runs,
        before_cost_tracking_runs=totals.before_cost_tracking_runs,
        local_runs=totals.local_runs,
        month=month_key(now),
        month_start=start.isoformat(),
        month_end=end.isoformat(),
        allowed=allowance_active(session, now),
        note=note,
    )


def reached(session: Session, now: datetime) -> bool:
    """Return True when this month's budget is used up and the rest of it is not allowed."""
    state = status(session, now)
    return state.level == "reached" and not state.allowed
