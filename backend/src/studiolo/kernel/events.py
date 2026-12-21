"""Event bus: relays the transactional outbox into the events table and notifies subscribers."""

import contextlib
import json
import logging
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import iso_utc
from studiolo.storage.sqlutil import execute_dml
from studiolo.storage.uow import unit_of_work

log = logging.getLogger(__name__)
BATCH = 500
RETENTION_DAYS = 14
PRUNE_EVERY_SECONDS = 24 * 3600


class Event(BaseModel):
    """One durable event; `id` is monotonic and doubles as the SSE `Last-Event-ID`."""

    id: int
    topic: str
    payload: dict[str, object]
    created_at: str


Subscriber = Callable[[Event], None]


class EventBus:
    """Outbox relay plus in-process fan-out."""

    def __init__(self, engine: Engine, clock: Callable[[], datetime] | None = None) -> None:
        """Bind to the database engine."""
        self._engine = engine
        self._clock = clock or (lambda: datetime.now(UTC))
        self._relay_lock = threading.Lock()
        self._subs: list[Subscriber] = []
        self._subs_lock = threading.Lock()
        self._last_prune = time.monotonic()

    def subscribe(self, callback: Subscriber) -> Callable[[], None]:
        """Register a callback for newly relayed events; returns the unsubscribe function."""
        with self._subs_lock:
            self._subs.append(callback)

        def unsubscribe() -> None:
            with self._subs_lock, contextlib.suppress(ValueError):
                self._subs.remove(callback)

        return unsubscribe

    def relay(self) -> list[Event]:
        """Move pending outbox rows into `events` (once each, in order) and notify subscribers."""
        relayed: list[Event] = []
        with self._relay_lock:
            while True:
                batch, fetched = self._relay_batch()
                relayed.extend(batch)
                if fetched < BATCH:
                    break
        if time.monotonic() - self._last_prune >= PRUNE_EVERY_SECONDS:
            self.prune()
        with self._subs_lock:
            subs = list(self._subs)
        for event in relayed:
            for sub in subs:
                try:
                    sub(event)
                except Exception:  # a broken subscriber must not stop the others
                    log.exception("event subscriber failed")
        return relayed

    def _relay_batch(self) -> tuple[list[Event], int]:
        out: list[Event] = []
        with unit_of_work(self._engine) as uow:
            rows = uow.session.execute(
                text(
                    "SELECT id, topic, payload FROM outbox WHERE relayed_at IS NULL "
                    "ORDER BY id LIMIT :n"
                ),
                {"n": BATCH},
            ).all()
            for row in rows:
                now = iso_utc(self._clock())
                # The conditional update claims the row, so concurrent relays never duplicate it.
                claimed = execute_dml(
                    uow.session,
                    "UPDATE outbox SET relayed_at = :t WHERE id = :i AND relayed_at IS NULL",
                    {"t": now, "i": row[0]},
                )
                if claimed.rowcount != 1:
                    continue
                inserted = execute_dml(
                    uow.session,
                    "INSERT INTO events (topic, payload, created_at) VALUES (:t, :p, :c)",
                    {"t": row[1], "p": row[2], "c": now},
                )
                out.append(
                    Event(
                        id=int(inserted.lastrowid),
                        topic=str(row[1]),
                        payload=json.loads(str(row[2])),
                        created_at=now,
                    )
                )
            fetched = len(rows)
        return out, fetched

    def prune(self, days: int = RETENTION_DAYS) -> int:
        """Delete relayed outbox rows and events older than `days`; returns rows removed.

        Event ids keep counting up (AUTOINCREMENT), so a client resuming past the cut loses nothing.
        """
        self._last_prune = time.monotonic()
        cutoff = iso_utc(self._clock() - timedelta(days=days))
        with unit_of_work(self._engine) as uow:
            old_outbox = execute_dml(
                uow.session,
                "DELETE FROM outbox WHERE relayed_at IS NOT NULL AND relayed_at < :c",
                {"c": cutoff},
            )
            old_events = execute_dml(
                uow.session, "DELETE FROM events WHERE created_at < :c", {"c": cutoff}
            )
            return int(old_outbox.rowcount) + int(old_events.rowcount)

    def latest_id(self) -> int:
        """Return the newest event id (0 when there are none)."""
        with Session(self._engine) as session:
            value = session.execute(text("SELECT COALESCE(MAX(id), 0) FROM events")).scalar()
        return int(value or 0)

    def fetch_after(self, last_id: int, limit: int = 200) -> list[Event]:
        """Events with id greater than `last_id`, oldest first (used by SSE and resume)."""
        with Session(self._engine) as session:
            rows = session.execute(
                text(
                    "SELECT id, topic, payload, created_at FROM events WHERE id > :i "
                    "ORDER BY id LIMIT :n"
                ),
                {"i": last_id, "n": limit},
            ).all()
        return [Event(id=r[0], topic=r[1], payload=json.loads(r[2]), created_at=r[3]) for r in rows]
