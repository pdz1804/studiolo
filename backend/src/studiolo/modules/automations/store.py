"""Automation rows and their run history (plain SQL; every function takes an open session)."""

import json
from datetime import datetime
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.automations import AutomationRecord, AutomationRun
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id
from studiolo.storage.sqlutil import execute_dml

LIVE = ("queued", "running", "retrying")
_AUTO = (
    "id, name, enabled, kind, cron, topic, watch_path, agent_id, skill, prompt, next_run_at, "
    "last_run_at, last_status, last_error, deleted_at, created, updated"
)
_RUN = (
    "id, automation_id, trigger_text, status, attempt, run_id, created_at, started_at, "
    "finished_at, retry_at, error, summary, waiting_for_budget"
)


def stamp(moment: datetime) -> str:
    """Format a clock reading as stored (ISO with offset, second precision)."""
    return moment.isoformat(timespec="seconds")


def _opt(value: object) -> str | None:
    return None if value is None else str(value)


def _automation(row: tuple[object, ...]) -> AutomationRecord:
    return AutomationRecord(
        id=UUID(str(row[0])), name=str(row[1]), enabled=bool(row[2]),
        kind=str(row[3]),  # pyright: ignore[reportArgumentType]  # the CHECK constraint guards it
        cron=_opt(row[4]), topic=_opt(row[5]), watch_path=_opt(row[6]), agent_id=str(row[7]),
        skill=_opt(row[8]), prompt=str(row[9]), next_run_at=_opt(row[10]),
        last_run_at=_opt(row[11]),
        last_status=_opt(row[12]),  # pyright: ignore[reportArgumentType]
        last_error=_opt(row[13]), deleted_at=_opt(row[14]), created=str(row[15]),
        updated=str(row[16]),
    )  # fmt: skip


def _run(row: tuple[object, ...]) -> AutomationRun:
    return AutomationRun(
        id=UUID(str(row[0])), automation_id=UUID(str(row[1])), trigger_text=str(row[2]),
        status=str(row[3]),  # pyright: ignore[reportArgumentType]
        attempt=int(str(row[4])), run_id=None if row[5] is None else UUID(str(row[5])),
        created_at=str(row[6]), started_at=_opt(row[7]), finished_at=_opt(row[8]),
        retry_at=_opt(row[9]), error=_opt(row[10]), summary=_opt(row[11]),
        waiting_for_budget=bool(row[12]),
    )  # fmt: skip


def list_automations(session: Session, *, deleted: bool) -> list[AutomationRecord]:
    """Live (or trashed) automations, newest first."""
    clause = "IS NOT NULL" if deleted else "IS NULL"
    rows = session.execute(
        text(f"SELECT {_AUTO} FROM automations WHERE deleted_at {clause} ORDER BY created DESC, id")
    ).all()
    return [_automation(tuple(r)) for r in rows]


def get_automation(session: Session, automation_id: UUID) -> AutomationRecord:
    """One automation (trashed ones included), or NOT_FOUND."""
    row = session.execute(
        text(f"SELECT {_AUTO} FROM automations WHERE id = :i"), {"i": str(automation_id)}
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "automation not found")
    return _automation(tuple(row))


def get_live(session: Session, automation_id: UUID) -> AutomationRecord:
    """One automation that is not in the Trash, or NOT_FOUND."""
    record = get_automation(session, automation_id)
    if record.deleted_at is not None:
        raise AppError(ErrorCode.NOT_FOUND, "automation not found")
    return record


def find_live_by_skill(session: Session, skill: str) -> AutomationRecord | None:
    """Find the live automation using `skill`, when there is one."""
    row = session.execute(
        text(
            f"SELECT {_AUTO} FROM automations WHERE skill = :s AND deleted_at IS NULL "
            "ORDER BY created DESC, id LIMIT 1"
        ),
        {"s": skill},
    ).first()
    return None if row is None else _automation(tuple(row))


def new_automation_id() -> UUID:
    """Mint an automation id."""
    return new_id()


def list_runs(session: Session, automation_id: UUID, limit: int) -> list[AutomationRun]:
    """List the attempts of one automation, newest first."""
    rows = session.execute(
        text(
            f"SELECT {_RUN} FROM automation_runs WHERE automation_id = :a "
            "ORDER BY created_at DESC, rowid DESC LIMIT :n"
        ),
        {"a": str(automation_id), "n": limit},
    ).all()
    return [_run(tuple(r)) for r in rows]


def get_run(session: Session, run_id: UUID) -> AutomationRun:
    """One attempt, or NOT_FOUND."""
    row = session.execute(
        text(f"SELECT {_RUN} FROM automation_runs WHERE id = :i"), {"i": str(run_id)}
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "automation run not found")
    return _run(tuple(row))


def has_live_run(session: Session, automation_id: UUID) -> bool:
    """Whether an attempt is queued, running or waiting to retry."""
    marks = ",".join(f"'{s}'" for s in LIVE)
    row = session.execute(
        text(f"SELECT 1 FROM automation_runs WHERE automation_id = :a AND status IN ({marks})"),
        {"a": str(automation_id)},
    ).first()
    return row is not None


def create_run(
    session: Session,
    automation_id: UUID,
    trigger_text: str,
    now: datetime,
    causation: list[str] | None = None,
) -> UUID:
    """Queue one attempt; `causation` lists the automations whose runs led to it (oldest first)."""
    run_id = new_id()
    session.execute(
        text(
            "INSERT INTO automation_runs (id, automation_id, trigger_text, status, attempt, "
            "created_at, causation) VALUES (:i, :a, :t, 'queued', 1, :c, :w)"
        ),
        {"i": str(run_id), "a": str(automation_id), "t": trigger_text[:600], "c": stamp(now),
         "w": json.dumps(causation or [])},
    )  # fmt: skip
    return run_id


def record_refused(
    session: Session,
    automation_id: UUID,
    trigger_text: str,
    now: datetime,
    causation: list[str],
    reason: str,
) -> UUID:
    """Write down a trigger that was refused: a finished, failed attempt that never started.

    The automation's own last outcome is left alone: nothing ran. The refusal shows in its history.
    """
    run_id = create_run(session, automation_id, trigger_text, now, causation)
    session.execute(
        text(
            "UPDATE automation_runs SET status = 'failed', finished_at = :t, error = :e "
            "WHERE id = :i"
        ),
        {"t": stamp(now), "e": reason, "i": str(run_id)},
    )
    return run_id


def causing_chain(session: Session, agent_run_id: UUID) -> list[str]:
    """Return the automations that led to `agent_run_id`, oldest first, ending with its own.

    Empty when the agent run did not belong to an automation (a chat, or the owner).
    """
    row = session.execute(
        text(
            "SELECT automation_id, causation FROM automation_runs WHERE run_id = :r "
            "ORDER BY created_at DESC, rowid DESC LIMIT 1"
        ),
        {"r": str(agent_run_id)},
    ).first()
    if row is None:  # the attempt has not recorded its agent run yet: find it by its subject
        row = session.execute(
            text(
                "SELECT a.automation_id, a.causation FROM automation_runs a "
                "JOIN runs r ON r.subject = a.automation_id AND r.trigger = 'automation' "
                "WHERE r.id = :r AND a.status IN ('running', 'retrying') "
                "ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1"
            ),
            {"r": str(agent_run_id)},
        ).first()
    if row is None:
        return []
    return [*json.loads(str(row[1])), str(row[0])]


def claim_run(session: Session, run_id: UUID, now: datetime) -> bool:
    """Move a queued attempt to running; False when someone else already took it."""
    result = execute_dml(
        session,
        "UPDATE automation_runs SET status = 'running', started_at = :s "
        "WHERE id = :i AND status = 'queued' AND waiting_for_budget = 0",
        {"s": stamp(now), "i": str(run_id)},
    )
    return result.rowcount == 1


def queued_ids(session: Session) -> list[UUID]:
    """Return the attempts waiting for a worker, oldest first."""
    rows = session.execute(
        text(
            "SELECT id FROM automation_runs WHERE status = 'queued' "
            "AND waiting_for_budget = 0 ORDER BY created_at, rowid"
        )
    ).all()
    return [UUID(str(r[0])) for r in rows]


def mark_waiting_for_budget(session: Session, run_id: UUID) -> None:
    """Park a claimed attempt back in the queue until the monthly budget allows it again."""
    session.execute(
        text(
            "UPDATE automation_runs SET status = 'queued', waiting_for_budget = 1, "
            "started_at = NULL WHERE id = :i"
        ),
        {"i": str(run_id)},
    )


def release_waiting_for_budget(session: Session) -> list[UUID]:
    """Let queued attempts waiting for the budget run again; returns their ids, oldest first."""
    rows = session.execute(
        text(
            "SELECT id FROM automation_runs WHERE status = 'queued' AND waiting_for_budget = 1 "
            "ORDER BY created_at, rowid"
        )
    ).all()
    if rows:
        session.execute(
            text("UPDATE automation_runs SET waiting_for_budget = 0 WHERE waiting_for_budget = 1")
        )
    return [UUID(str(r[0])) for r in rows]


def due_retries(session: Session, now: datetime) -> list[UUID]:
    """Move attempts whose backoff is over back to queued; each is returned exactly once.

    A retry of an automation that was switched off or deleted is cancelled instead, with a reason.
    """
    rows = session.execute(
        text(
            "SELECT r.id, r.retry_at, a.enabled, a.deleted_at FROM automation_runs r "
            "JOIN automations a ON a.id = r.automation_id WHERE r.status = 'retrying'"
        )
    ).all()
    ready: list[UUID] = []
    for row in rows:
        run_id = str(row[0])
        if not row[2] or row[3] is not None:
            session.execute(
                text(
                    "UPDATE automation_runs SET status = 'failed', finished_at = :f, "
                    "retry_at = NULL, error = :e WHERE id = :i"
                ),
                {"f": stamp(now), "i": run_id,
                 "e": "This automation was turned off, so the retry was cancelled."},
            )  # fmt: skip
        elif datetime.fromisoformat(str(row[1])) <= now:
            session.execute(
                text("UPDATE automation_runs SET status = 'queued', retry_at = NULL WHERE id = :i"),
                {"i": run_id},
            )
            ready.append(UUID(run_id))
    return ready


def set_linked_run(session: Session, run_id: UUID, agent_run_id: UUID) -> None:
    """Remember which agent run an attempt is using."""
    session.execute(
        text("UPDATE automation_runs SET run_id = :r WHERE id = :i"),
        {"r": str(agent_run_id), "i": str(run_id)},
    )


def finish_run(
    session: Session,
    run_id: UUID,
    status: str,
    now: datetime,
    *,
    error: str | None = None,
    summary: str | None = None,
    agent_run_id: UUID | None = None,
) -> None:
    """Close an attempt as succeeded or failed."""
    session.execute(
        text(
            "UPDATE automation_runs SET status = :s, finished_at = :f, error = :e, "
            "summary = :m, run_id = COALESCE(:r, run_id) WHERE id = :i"
        ),
        {"s": status, "f": stamp(now), "e": error, "m": summary,
         "r": None if agent_run_id is None else str(agent_run_id), "i": str(run_id)},
    )  # fmt: skip


def schedule_retry(
    session: Session,
    run_id: UUID,
    attempt: int,
    retry_at: datetime,
    error: str,
    agent_run_id: UUID | None,
) -> None:
    """Park a failed attempt until its backoff ends; `attempt` is the number of the NEXT try."""
    session.execute(
        text(
            "UPDATE automation_runs SET status = 'retrying', attempt = :a, retry_at = :t, "
            "error = :e, run_id = COALESCE(:r, run_id) WHERE id = :i"
        ),
        {"a": attempt, "t": stamp(retry_at), "e": error,
         "r": None if agent_run_id is None else str(agent_run_id), "i": str(run_id)},
    )  # fmt: skip


def record_outcome(
    session: Session, automation_id: UUID, now: datetime, status: str, error: str | None
) -> None:
    """Copy the latest outcome onto the automation, for the list view."""
    session.execute(
        text(
            "UPDATE automations SET last_run_at = :t, last_status = :s, last_error = :e "
            "WHERE id = :i"
        ),
        {"t": stamp(now), "s": status, "e": error, "i": str(automation_id)},
    )


def fail_stale(session: Session, now: datetime) -> int:
    """Close attempts a previous process left 'running': they can never finish."""
    result = execute_dml(
        session,
        "UPDATE automation_runs SET status = 'failed', finished_at = :f, "
        "error = 'Studiolo was closed while this was running.' WHERE status = 'running'",
        {"f": stamp(now)},
    )
    return int(result.rowcount)
