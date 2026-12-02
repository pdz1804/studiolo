"""Scheduler interface. Only a stub for now: automations (cron/event/file triggers) come later."""

from typing import Protocol


class Scheduler(Protocol):
    """What the kernel will offer to automations once they exist."""

    def schedule(self, job_id: str, cron: str, action: str) -> None:
        """Run `action` on a cron schedule."""
        ...

    def cancel(self, job_id: str) -> None:
        """Stop a scheduled job."""
        ...


class StubScheduler:
    """Placeholder that refuses clearly instead of pretending to schedule."""

    def schedule(self, job_id: str, cron: str, action: str) -> None:
        """Not implemented yet."""
        raise NotImplementedError("the scheduler arrives with automations")

    def cancel(self, job_id: str) -> None:
        """Not implemented yet."""
        raise NotImplementedError("the scheduler arrives with automations")
