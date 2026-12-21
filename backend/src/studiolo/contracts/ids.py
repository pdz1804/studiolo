"""Identifier and clock helpers: every entity id is a UUID stored as its canonical string."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from studiolo.contracts.errors import AppError, ErrorCode


def new_id() -> UUID:
    """Mint a fresh random entity id."""
    return uuid4()


def utc_cutoff_iso(days: int) -> str:
    """Return the ISO timestamp `days` ago, in the same format as `utc_now_iso`."""
    stamp = datetime.now(UTC) - timedelta(days=days)
    return stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_id(value: str) -> UUID:
    """Parse a canonical UUID string, raising a typed error for anything else."""
    try:
        return UUID(value)
    except (ValueError, AttributeError, TypeError) as exc:
        raise AppError(ErrorCode.INVALID_INPUT, f"not a valid id: {value!r}") from exc


def iso_utc(moment: datetime) -> str:
    """Return an aware datetime as the sortable UTC ISO-8601 form stored in the database."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def utc_now_iso() -> str:
    """Return the current UTC time as a sortable ISO-8601 string with millisecond precision."""
    return iso_utc(datetime.now(UTC))
