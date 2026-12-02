"""SQL for `source_snapshots`: a captured page moves queued -> fetching -> fetched | failed."""

import hashlib
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.capture import CaptureStatus, CaptureStep
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.modules.capture.failures import Failure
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


def mark_failed(session: Session, snapshot_id: UUID, failure: Failure) -> None:
    """Record which step failed and why. Only the plain reason is stored, never raw detail."""
    session.execute(
        text(
            "UPDATE source_snapshots SET status = 'failed', error = :e, failed_step = :s, "
            "failure_code = :c, failed_at = :n, dismissed_at = NULL WHERE id = :i"
        ),
        {"e": failure.reason, "s": failure.step, "c": failure.code, "n": utc_now_iso(),
         "i": str(snapshot_id)},
    )  # fmt: skip


def retry(session: Session, snapshot_id: UUID) -> CaptureStep | None:
    """Re-queue a failed capture from the step that failed; None when it is not failed.

    Fetch and extract failures go back to `queued` (the page is fetched again, so the address check
    runs again). Distill and waiting-for-model failures keep the stored page and only lose their
    run link, so a restart that interrupts the retry still finds them. The conditional update lets
    exactly one caller win; a second call changes nothing.
    """
    row = session.execute(
        text("SELECT failed_step FROM source_snapshots WHERE id = :i AND status = 'failed'"),
        {"i": str(snapshot_id)},
    ).first()
    if row is None or row[0] is None:
        return None
    step: CaptureStep = row[0]
    again_fetch = step in ("fetch", "extract")
    won = execute_dml(
        session,
        "UPDATE source_snapshots SET status = :s, error = NULL, failed_step = NULL, "
        "failure_code = NULL, failed_at = NULL, dismissed_at = NULL, attempts = attempts + 1, "
        "run_id = CASE WHEN :f THEN run_id ELSE NULL END "
        "WHERE id = :i AND status = 'failed'",
        {"s": "queued" if again_fetch else "fetched", "f": again_fetch, "i": str(snapshot_id)},
    )
    return step if won.rowcount == 1 else None


def set_dismissed(session: Session, snapshot_id: UUID, dismissed: bool) -> bool:
    """Hide (or show again) a failed capture; True when the state changed."""
    won = execute_dml(
        session,
        "UPDATE source_snapshots SET dismissed_at = :d WHERE id = :i AND status = 'failed' "
        "AND (dismissed_at IS NULL) = :was",
        {"d": utc_now_iso() if dismissed else None, "i": str(snapshot_id), "was": dismissed},
    )
    return won.rowcount == 1


def list_failed(session: Session, dismissed: bool) -> list[CaptureStatus]:
    """Failed captures (or the dismissed ones), newest failure first."""
    rows = session.execute(
        text(
            "SELECT id FROM source_snapshots WHERE status = 'failed' "
            "AND (dismissed_at IS NOT NULL) = :d ORDER BY failed_at DESC, id LIMIT 200"
        ),
        {"d": dismissed},
    ).all()
    return [get_status(session, UUID(str(r[0]))) for r in rows]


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
            "SELECT url, final_url, title, status, error, untrusted, run_id, created, fetched_at, "
            "failed_step, failure_code, attempts, failed_at, dismissed_at "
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
        failed_step=row[9], failure_code=row[10], attempts=int(row[11]), failed_at=row[12],
        dismissed=row[13] is not None,
        run_id=None if row[6] is None else UUID(str(row[6])), created=str(row[7]),
        fetched_at=row[8], draft_ids=[UUID(str(r[0])) for r in drafts],
    )  # fmt: skip
