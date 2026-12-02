"""Transactional outbox: events are written with the change, then relayed by the kernel bus."""

import json

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import utc_now_iso


def enqueue(session: Session, topic: str, payload: dict[str, object]) -> None:
    """Add an event to the outbox inside the caller's transaction."""
    session.execute(
        text("INSERT INTO outbox (topic, payload, created_at) VALUES (:t, :p, :c)"),
        {"t": topic, "p": json.dumps(payload, ensure_ascii=False), "c": utc_now_iso()},
    )
