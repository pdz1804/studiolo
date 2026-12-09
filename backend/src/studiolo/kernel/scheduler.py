"""What the kernel knows of the automation scheduler (the module that owns it lives above)."""

from datetime import UTC, datetime
from typing import Protocol
from uuid import UUID

from tzlocal import get_localzone


def local_now() -> datetime:
    """Return the current time in the machine's local IANA zone, so daylight saving applies."""
    return datetime.now(UTC).astimezone(get_localzone())


class Scheduler(Protocol):
    """Offered to actions by the running app; absent in the CLI and MCP processes."""

    def tick(self) -> list[UUID]:
        """Queue everything due now and start it; returns the attempts queued."""
        ...
