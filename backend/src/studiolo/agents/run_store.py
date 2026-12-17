"""The run log: each run and each step is saved in its own short transaction as it happens.

A run must never hold a write transaction open while the model thinks, so every call here opens,
writes and commits immediately (and then relays the outbox so the UI sees the step at once).
"""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.runs import RunDetail, RunRecord, RunStatus, RunStep
from studiolo.kernel import Kernel
from studiolo.storage.outbox import enqueue

MAX_DETAIL = 2000
# A tool result is kept whole for the owner up to this many characters (the model sees far less).
MAX_FULL_DETAIL = 1_000_000
# A longer result ends with this, so the owner can tell it was cut.
CUT_MARK = "…(cut)"
# A run still "running" after this long is a crash leftover, not a turn in progress.
STALE_AFTER = timedelta(minutes=10)
_COLUMNS = (
    "id, trigger, status, agent_id, subject, model_profile, steps, input_tokens, "
    "output_tokens, started_at, finished_at, error"
)


def _clip(value: str | None, limit: int = MAX_DETAIL, mark: str = "…") -> str | None:
    if value is None or len(value) <= limit:
        return value
    return value[: limit - len(mark)] + mark


def start_run(
    kernel: Kernel,
    *,
    trigger: str,
    agent_id: str,
    subject: str,
    model_profile: str,
    exclusive: bool = False,
    check: Callable[[Session], None] | None = None,
) -> UUID:
    """Create a `running` run row and announce it.

    With `exclusive`, a live run of the same trigger and subject is a CONFLICT (checked in the
    same write transaction, so two requests cannot both pass). `check` runs in that transaction too
    and may raise to refuse the run.
    """
    run_id = new_id()
    with kernel.uow() as uow:
        if exclusive and _has_live_run(uow.session, trigger, subject):
            raise AppError(ErrorCode.CONFLICT, "this chat is already answering: wait for it")
        if check is not None:
            check(uow.session)
        uow.session.execute(
            text(
                "INSERT INTO runs (id, trigger, status, agent_id, subject, model_profile, "
                "started_at) VALUES (:i, :t, 'running', :a, :s, :m, :c)"
            ),
            {"i": str(run_id), "t": trigger, "a": agent_id, "s": subject, "m": model_profile,
             "c": utc_now_iso()},
        )  # fmt: skip
        enqueue(uow.session, "run.started", {"run_id": str(run_id), "agent": agent_id})
    kernel.bus.relay()
    return run_id


def _has_live_run(session: Session, trigger: str, subject: str) -> bool:
    rows = session.execute(
        text(
            "SELECT started_at FROM runs WHERE trigger = :t AND subject = :s AND status = 'running'"
        ),
        {"t": trigger, "s": subject},
    ).all()
    cutoff = datetime.now(UTC) - STALE_AFTER
    return any(datetime.fromisoformat(str(r[0])) > cutoff for r in rows)


def record_step(
    kernel: Kernel,
    run_id: UUID,
    kind: str,
    name: str | None = None,
    detail: str | None = None,
    full: str | None = None,
    call_id: str | None = None,
) -> int:
    """Append a step (numbered from 1) and bump the run's step counter; returns the number.

    `detail` is kept as a short preview. When `full` is longer than the preview it is kept too
    (up to `MAX_FULL_DETAIL`), so the owner can open the whole result later. `call_id` is the
    model's id for a tool call, on both the call and its result: parallel calls finish in any order.
    """
    with kernel.uow() as uow:
        number = int(
            uow.session.execute(
                text("UPDATE runs SET steps = steps + 1 WHERE id = :i RETURNING steps"),
                {"i": str(run_id)},
            ).scalar_one()
        )
        uow.session.execute(
            text(
                "INSERT INTO run_steps "
                "(run_id, n, kind, name, detail, created_at, full_detail, call_id) "
                "VALUES (:i, :n, :k, :name, :d, :c, :f, :cid)"
            ),
            {"i": str(run_id), "n": number, "k": kind, "name": name, "d": _clip(detail),
             "c": utc_now_iso(),
             "f": _clip(full, MAX_FULL_DETAIL, CUT_MARK) if full and len(full) > MAX_DETAIL
             else None,
             "cid": call_id},
        )  # fmt: skip
        enqueue(uow.session, "run.step", {"run_id": str(run_id), "n": number, "kind": kind})
    kernel.bus.relay()
    return number


def finish_run(
    kernel: Kernel,
    run_id: UUID,
    status: RunStatus,
    *,
    error: str | None = None,
    input_tokens: int = 0,
    output_tokens: int = 0,
    last_request_input_tokens: int | None = None,
) -> None:
    """Close a run with its outcome and token usage."""
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "UPDATE runs SET status = :s, error = :e, input_tokens = :a, output_tokens = :b, "
                "last_request_input_tokens = :l, finished_at = :f WHERE id = :i"
            ),
            {"s": status.value, "e": _clip(error), "a": input_tokens, "b": output_tokens,
             "l": last_request_input_tokens, "f": utc_now_iso(), "i": str(run_id)},
        )  # fmt: skip
        enqueue(uow.session, "run.finished", {"run_id": str(run_id), "status": status.value})
    kernel.bus.relay()


def _record(row: tuple[object, ...]) -> RunRecord:
    return RunRecord(
        id=UUID(str(row[0])), trigger=str(row[1]), status=RunStatus(str(row[2])),
        agent_id=None if row[3] is None else str(row[3]),
        subject=None if row[4] is None else str(row[4]),
        model_profile=None if row[5] is None else str(row[5]),
        steps=int(str(row[6])), input_tokens=int(str(row[7])), output_tokens=int(str(row[8])),
        started_at=str(row[9]), finished_at=None if row[10] is None else str(row[10]),
        error=None if row[11] is None else str(row[11]),
    )  # fmt: skip


def list_runs(kernel: Kernel, limit: int) -> list[RunRecord]:
    """Recent runs, newest first."""
    with kernel.uow(write=False) as uow:
        rows = uow.session.execute(
            text(f"SELECT {_COLUMNS} FROM runs ORDER BY started_at DESC, id LIMIT :n"), {"n": limit}
        ).all()
    return [_record(tuple(r)) for r in rows]


def get_run(kernel: Kernel, run_id: UUID, full_step: int | None = None) -> RunDetail:
    """One run with its steps, or NOT_FOUND.

    Each step says whether a longer result was kept (`has_full`); the text itself comes back only
    for `full_step`, so opening a run stays light.
    """
    with kernel.uow(write=False) as uow:
        row = uow.session.execute(
            text(f"SELECT {_COLUMNS} FROM runs WHERE id = :i"), {"i": str(run_id)}
        ).first()
        if row is None:
            raise AppError(ErrorCode.NOT_FOUND, "run not found")
        steps = uow.session.execute(
            text("SELECT n, kind, name, detail, created_at, full_detail IS NOT NULL, "
                 "CASE WHEN n = :n THEN full_detail END, call_id FROM run_steps WHERE run_id = :i "
                 "ORDER BY n"),
            {"i": str(run_id), "n": full_step if full_step is not None else -1},
        ).all()  # fmt: skip
    return RunDetail(
        **_record(tuple(row)).model_dump(),
        step_log=[
            RunStep(
                n=int(r[0]),
                kind=str(r[1]),
                name=r[2],
                detail=r[3],
                created_at=str(r[4]),
                has_full=bool(r[5]),
                full_detail=r[6],
                call_id=r[7],
            )
            for r in steps
        ],
    )
