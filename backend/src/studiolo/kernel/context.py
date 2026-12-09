"""Who is calling an action (CallerContext) and what a running handler can reach (ActionContext)."""

from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.orm import Session

from studiolo.contracts.permissions import OUTSIDE_SURFACES, Surface
from studiolo.storage.outbox import enqueue
from studiolo.storage.uow import UnitOfWork

CAUSED_BY_RUN = "caused_by_run"

if TYPE_CHECKING:
    from studiolo.kernel.kernel import Kernel


@dataclass(frozen=True)
class CallerContext:
    """Facts about one invocation supplied by the transport that received it."""

    surface: Surface
    actor: str = "user"
    # True when untrusted content (a web page, a tool result) influenced this call.
    tainted: bool = False
    idempotency_key: str | None = None
    # Set by an agent run so actions can trust where a call comes from instead of its payload.
    run_id: UUID | None = None
    snapshot_id: UUID | None = None

    @property
    def outside_principal(self) -> bool:
        """True for an agent or MCP client: its writes need approval and its output is untrusted."""
        return self.surface in OUTSIDE_SURFACES


@dataclass
class ActionContext:
    """Passed to handlers: the caller, the kernel services, and the open unit of work."""

    caller: CallerContext
    kernel: "Kernel"
    uow: UnitOfWork

    @property
    def session(self) -> Session:
        """The DB session of the invocation's transaction."""
        return self.uow.session

    def emit(self, topic: str, payload: dict[str, object]) -> None:
        """Queue an event in the same transaction as the handler's changes.

        An event caused by an agent run carries `caused_by_run`, so a listener can tell whom it
        came from (automations use it to refuse loops).
        """
        if self.caller.run_id is not None:
            payload = {**payload, CAUSED_BY_RUN: str(self.caller.run_id)}
        enqueue(self.uow.session, topic, payload)
