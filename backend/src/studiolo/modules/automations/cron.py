"""A small five-field cron parser (minute hour day-of-month month day-of-week), local time.

Supports `*`, numbers, lists (`1,15`), ranges (`1-5`) and steps (`*/15`, `10-30/5`). Day-of-week is
0-6 with 0 = Sunday (7 also means Sunday). As in classic cron, when both day-of-month and
day-of-week are restricted a day matches if EITHER matches. Times are naive local wall-clock times:
the scheduler passes local time in and gets local time out.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from studiolo.contracts.errors import AppError, ErrorCode

_RANGES = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))
_NAMES = ("minute", "hour", "day of month", "month", "day of week")
HORIZON_DAYS = 366 * 5


@dataclass(frozen=True)
class Cron:
    """A parsed schedule."""

    minutes: frozenset[int]
    hours: frozenset[int]
    days: frozenset[int]
    months: frozenset[int]
    weekdays: frozenset[int]  # 0-6, Sunday = 0
    any_day: bool
    any_weekday: bool

    def matches_day(self, moment: datetime) -> bool:
        """Whether the calendar day of `moment` is allowed."""
        weekday = (moment.weekday() + 1) % 7
        by_day = moment.day in self.days
        by_weekday = weekday in self.weekdays
        if self.any_day and self.any_weekday:
            return True
        if self.any_day:
            return by_weekday
        if self.any_weekday:
            return by_day
        return by_day or by_weekday

    def next_after(self, moment: datetime) -> datetime:
        """Return the first matching minute strictly after `moment` (naive local time)."""
        start = moment.replace(second=0, microsecond=0, tzinfo=None) + timedelta(minutes=1)
        day = start.replace(hour=0, minute=0)
        for offset in range(HORIZON_DAYS):
            candidate_day = day + timedelta(days=offset)
            if candidate_day.month not in self.months or not self.matches_day(candidate_day):
                continue
            for hour in sorted(self.hours):
                for minute in sorted(self.minutes):
                    found = candidate_day.replace(hour=hour, minute=minute)
                    if found >= start:
                        return found
        raise AppError(ErrorCode.INVALID_INPUT, "this schedule never runs (for example 31 Feb)")


def _field(raw: str, index: int) -> tuple[frozenset[int], bool]:
    low, high = _RANGES[index]
    name = _NAMES[index]
    values: set[int] = set()
    wildcard = raw == "*"
    for part in raw.split(","):
        step = 1
        base = part
        if "/" in part:
            base, _, step_text = part.partition("/")
            if not step_text.isdigit() or int(step_text) < 1:
                raise ValueError(f"the {name} step '{part}' is not a positive number")
            step = int(step_text)
        if base == "*":
            start, end = low, high
        elif "-" in base:
            a, _, b = base.partition("-")
            if not (a.isdigit() and b.isdigit()):
                raise ValueError(f"the {name} range '{base}' is not two numbers")
            start, end = int(a), int(b)
        elif base.isdigit():
            start = int(base)
            end = high if "/" in part else start
        else:
            raise ValueError(f"the {name} '{part}' is not a number, a range or *")
        if start < low or end > high or start > end:
            raise ValueError(f"the {name} must be between {low} and {high}")
        values.update(range(start, end + 1, step))
    if index == 4:
        values = {0 if v == 7 else v for v in values}
    return frozenset(values), wildcard


def parse_cron(expression: str) -> Cron:
    """Parse five space-separated fields; raise INVALID_INPUT with a plain sentence."""
    parts = expression.split()
    if len(parts) != 5:
        raise AppError(
            ErrorCode.INVALID_INPUT,
            "a schedule needs five parts: minute hour day month weekday (for example 0 20 * * 0)",
        )
    try:
        fields = [_field(raw, i) for i, raw in enumerate(parts)]
    except ValueError as exc:
        raise AppError(ErrorCode.INVALID_INPUT, str(exc)) from exc
    return Cron(
        minutes=fields[0][0], hours=fields[1][0], days=fields[2][0], months=fields[3][0],
        weekdays=fields[4][0], any_day=fields[2][1], any_weekday=fields[4][1],
    )  # fmt: skip
