"""SQL for `source_snapshots`: a captured page moves queued -> fetching -> fetched | failed."""

import hashlib
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.capture import CaptureStatus
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.storage.sqlutil import execute_dml

STALE_FETCH_MINUTES = 15  # a `fetching` row older than this belonged to a crashed worker


def create_queued(session: Session, url: str) -> UUID:
    """Insert a queued snapshot. `untrusted` is always 1: nothing promotes it later."""
    snapshot_id = new_id()
    session.execute(
        text(
            "INSERT INTO source_snapshots (id, url, status, untrusted, created) "
            "VALUES (:i, :u, 'queued', 1, :c)"
        ),
        {"i": str(snapshot_id), "u": url.strip(), "c": utc_now_iso()},
    )
    return snapshot_id


def claim(session: Session, snapshot_id: UUID) -> bool:
    """Move queued -> fetching; exactly one worker wins."""
    won = execute_dml(
        session,
        "UPDATE source_snapshots SET status = 'fetching' WHERE id = :i AND status = 'queued'",
        {"i": str(snapshot_id)},
    )
    return won.rowcount == 1


def mark_fetched(
    session: Session, snapshot_id: UUID, *, final_url: str, title: str | None,
    attribution: str | None, content: str,
) -> None:  # fmt: skip
    """Store the extracted text with its hash."""
    session.execute(
        text(
            "UPDATE source_snapshots SET status = 'fetched', final_url = :f, title = :t, "
            "attribution = :a, content = :c, sha256 = :h, fetched_at = :n, error = NULL "
            "WHERE id = :i"
        ),
        {"f": final_url, "t": title, "a": attribution, "c": content,
         "h": hashlib.sha256(content.encode()).hexdigest(), "n": utc_now_iso(),
         "i": str(snapshot_id)},
    )  # fmt: skip


def mark_failed(session: Session, snapshot_id: UUID, error: str) -> None:
    """Record why a capture failed."""
    session.execute(
        text("UPDATE source_snapshots SET status = 'failed', error = :e WHERE id = :i"),
        {"e": error[:1000], "i": str(snapshot_id)},
    )


def set_run(session: Session, snapshot_id: UUID, run_id: UUID) -> None:
    """Link the Distill run to its snapshot."""
    session.execute(
        text("UPDATE source_snapshots SET run_id = :r WHERE id = :i"),
        {"r": str(run_id), "i": str(snapshot_id)},
    )


def requeue_stale(session: Session) -> list[UUID]:
    """Put abandoned `fetching` rows back in the queue; returns every id now waiting."""
    cutoff = (
        (datetime.now(UTC) - timedelta(minutes=STALE_FETCH_MINUTES))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    session.execute(
        text("UPDATE source_snapshots SET status = 'queued' WHERE status = 'fetching' "
             "AND created < :c"),
        {"c": cutoff},
    )  # fmt: skip
    rows = session.execute(
        text("SELECT id FROM source_snapshots WHERE status = 'queued' ORDER BY created")
    ).all()
    return [UUID(str(r[0])) for r in rows]


def stuck_after_fetch(session: Session) -> list[tuple[UUID, UUID | None]]:
    """List fetched pages whose Distill run never finished: (snapshot id, unfinished run id).

    A page is stuck when it has no draft and either never got a run or its run is still marked
    `running` (the process died). Runs that ended `failed` are not retried: that would loop.
    """
    rows = session.execute(
        text(
            "SELECT s.id, r.id FROM source_snapshots s LEFT JOIN runs r ON r.id = s.run_id "
            "WHERE s.status = 'fetched' AND s.content IS NOT NULL "
            "AND (s.run_id IS NULL OR r.status = 'running') "
            "AND NOT EXISTS (SELECT 1 FROM review_items i WHERE i.snapshot_id = s.id) "
            "ORDER BY s.created"
        )
    ).all()
    return [(UUID(str(r[0])), None if r[1] is None else UUID(str(r[1]))) for r in rows]


def load_content(session: Session, snapshot_id: UUID) -> tuple[str, str, str | None, str]:
    """(url, final url, title, text) of a fetched snapshot."""
    row = session.execute(
        text("SELECT url, final_url, title, content FROM source_snapshots WHERE id = :i"),
        {"i": str(snapshot_id)},
    ).first()
    if row is None or row[3] is None:
        raise AppError(ErrorCode.NOT_FOUND, "snapshot not found")
    return str(row[0]), str(row[1] or row[0]), row[2], str(row[3])


def get_status(session: Session, snapshot_id: UUID) -> CaptureStatus:
    """Status of one capture, including the drafts its run produced."""
    row = session.execute(
        text(
            "SELECT url, final_url, title, status, error, untrusted, run_id, created, fetched_at "
            "FROM source_snapshots WHERE id = :i"
        ),
        {"i": str(snapshot_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "capture not found")
    drafts = session.execute(
        text("SELECT id FROM review_items WHERE snapshot_id = :i ORDER BY created"),
        {"i": str(snapshot_id)},
    ).all()
    return CaptureStatus(
        snapshot_id=snapshot_id, url=str(row[0]), final_url=row[1], title=row[2],
        status=row[3], error=row[4], untrusted=bool(row[5]),
        run_id=None if row[6] is None else UUID(str(row[6])), created=str(row[7]),
        fetched_at=row[8], draft_ids=[UUID(str(r[0])) for r in drafts],
    )  # fmt: skip
