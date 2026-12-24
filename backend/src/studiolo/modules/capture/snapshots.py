"""SQL for `source_snapshots`: a captured page moves queued -> fetching -> fetched | failed."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.capture import CaptureSourceOutput, CaptureStatus, CaptureStep
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.kernel.context import CAUSED_BY_RUN
from studiolo.modules.capture.failures import Failure
from studiolo.storage.sqlutil import execute_dml

STALE_FETCH_MINUTES = 15  # a `fetching` row older than this belonged to a crashed worker


def create_queued(session: Session, url: str, caused_by_run: UUID | None = None) -> UUID:
    """Insert a queued snapshot. `untrusted` is always 1: nothing promotes it later.

    `caused_by_run` is the agent run that asked for the capture, so the events the pipeline
    emits later can name it.
    """
    snapshot_id = new_id()
    session.execute(
        text(
            "INSERT INTO source_snapshots (id, url, status, untrusted, created, caused_by_run) "
            "VALUES (:i, :u, 'queued', 1, :c, :r)"
        ),
        {"i": str(snapshot_id), "u": url.strip(), "c": utc_now_iso(),
         "r": None if caused_by_run is None else str(caused_by_run)},
    )  # fmt: skip
    return snapshot_id


def cause_of(session: Session, snapshot_id: UUID) -> dict[str, object]:
    """Return the `caused_by_run` payload entry for this capture (empty when no run asked)."""
    value = session.execute(
        text("SELECT caused_by_run FROM source_snapshots WHERE id = :i"), {"i": str(snapshot_id)}
    ).scalar()
    return {} if value is None else {CAUSED_BY_RUN: str(value)}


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
            "attribution = :a, content = :c, sha256 = :h, fetched_at = :n, error = NULL, "
            "distilling = 1, waiting_for_budget = 0 WHERE id = :i"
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
            "failure_code = :c, failed_at = :n, dismissed_at = NULL, distilling = 0 "
            "WHERE id = :i"
        ),
        {"e": failure.reason, "s": failure.step, "c": failure.code, "n": utc_now_iso(),
         "i": str(snapshot_id)},
    )  # fmt: skip


def claim_distill(session: Session, snapshot_id: UUID) -> bool:
    """Take the Distill step of a fetched page; exactly one caller wins until it releases."""
    won = execute_dml(
        session,
        "UPDATE source_snapshots SET distilling = 1 WHERE id = :i AND status = 'fetched' "
        "AND distilling = 0 AND waiting_for_budget = 0 "
        "AND NOT EXISTS (SELECT 1 FROM review_items r WHERE r.snapshot_id = :i)",
        {"i": str(snapshot_id)},
    )
    return won.rowcount == 1


def mark_waiting_for_budget(session: Session, snapshot_id: UUID) -> None:
    """Keep the stored page and release the Distill claim until the budget allows drafting."""
    session.execute(
        text("UPDATE source_snapshots SET waiting_for_budget = 1, distilling = 0 WHERE id = :i"),
        {"i": str(snapshot_id)},
    )


def release_waiting_for_budget(session: Session) -> list[UUID]:
    """Let fetched pages waiting for the budget draft again; returns their ids, oldest first."""
    rows = session.execute(
        text(
            "SELECT id FROM source_snapshots WHERE waiting_for_budget = 1 AND status = 'fetched' "
            "ORDER BY created"
        )
    ).all()
    session.execute(
        text("UPDATE source_snapshots SET waiting_for_budget = 0 WHERE waiting_for_budget = 1")
    )
    return [UUID(str(r[0])) for r in rows]


def release_distill(session: Session, snapshot_id: UUID) -> None:
    """Give the Distill step back (it finished or failed)."""
    session.execute(
        text("UPDATE source_snapshots SET distilling = 0 WHERE id = :i"),
        {"i": str(snapshot_id)},
    )


def release_all_distill_claims(session: Session) -> None:
    """At start-up no worker is alive, so every claim is a leftover from a crash."""
    session.execute(text("UPDATE source_snapshots SET distilling = 0 WHERE distilling = 1"))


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
    """Failed captures (or the dismissed ones), newest failure first, in one query."""
    rows = session.execute(
        text(
            f"{_STATUS_SELECT} WHERE s.status = 'failed' AND (s.dismissed_at IS NOT NULL) = :d "
            "ORDER BY s.failed_at DESC, s.id"
        ),
        {"d": dismissed},
    ).all()
    return [_to_status(r) for r in rows]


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
            "WHERE s.status = 'fetched' AND s.content IS NOT NULL AND s.waiting_for_budget = 0 "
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


# Draft ids come from a correlated subquery, so a list of captures is still one query.
_STATUS_SELECT = (
    "SELECT s.id, s.url, s.final_url, s.title, s.status, s.error, s.untrusted, s.run_id, "
    "s.created, s.fetched_at, s.failed_step, s.failure_code, s.attempts, s.failed_at, "
    "s.dismissed_at, (SELECT json_group_array(id) FROM "
    "(SELECT id FROM review_items WHERE snapshot_id = s.id ORDER BY created)), "
    "s.waiting_for_budget "
    "FROM source_snapshots s"
)


def _to_status(row: Any) -> CaptureStatus:
    return CaptureStatus(
        snapshot_id=UUID(str(row[0])), url=str(row[1]), final_url=row[2], title=row[3],
        status="waiting_for_budget" if row[16] else row[4], error=row[5], untrusted=bool(row[6]),
        run_id=None if row[7] is None else UUID(str(row[7])), created=str(row[8]),
        fetched_at=row[9], failed_step=row[10], failure_code=row[11], attempts=int(row[12]),
        failed_at=row[13], dismissed=row[14] is not None,
        draft_ids=[UUID(str(i)) for i in json.loads(row[15] or "[]")],
    )  # fmt: skip


def get_status(session: Session, snapshot_id: UUID) -> CaptureStatus:
    """Status of one capture, including the drafts its run produced."""
    row = session.execute(
        text(f"{_STATUS_SELECT} WHERE s.id = :i"), {"i": str(snapshot_id)}
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "capture not found")
    return _to_status(row)


def read_source(session: Session, snapshot_id: UUID) -> CaptureSourceOutput:
    """Return the stored page text of one capture, or NOT_FOUND when none was kept."""
    row = session.execute(
        text(
            "SELECT id, url, final_url, title, content, untrusted FROM source_snapshots "
            "WHERE id = :i"
        ),
        {"i": str(snapshot_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "capture not found")
    if row[4] is None:
        raise AppError(ErrorCode.NOT_FOUND, "this capture has no stored page text")
    return CaptureSourceOutput(
        snapshot_id=UUID(str(row[0])),
        url=str(row[1]),
        final_url=row[2],
        title=row[3],
        content=str(row[4]),
        untrusted=bool(row[5]),
    )
