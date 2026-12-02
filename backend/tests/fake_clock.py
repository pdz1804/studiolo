"""A controllable clock for scheduler and review-date tests (a fixed +07:00 zone, like Saigon)."""

from datetime import datetime, timedelta, timezone

SAIGON = timezone(timedelta(hours=7))


class FakeClock:
    """Callable returning a timezone-aware `now` that only moves when the test says so."""

    def __init__(self, start: datetime) -> None:
        """Start at `start` (naive values are read as +07:00)."""
        self.now = start if start.tzinfo else start.replace(tzinfo=SAIGON)

    def __call__(self) -> datetime:
        """Return the current fake time."""
        return self.now

    def advance(self, **delta: float) -> None:
        """Move forward, for example `clock.advance(seconds=30)`."""
        self.now += timedelta(**delta)
