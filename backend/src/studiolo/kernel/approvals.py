"""Approval gate: which invocations must wait for the owner, and the persisted requests."""

import json
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ValidationError
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.approvals import (
    ApprovalRecord,
    ApprovalRequired,
    ApprovalStatus,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel.context import ActionContext, CallerContext
from studiolo.kernel.registry import ActionSpec, Previewer
from studiolo.storage.outbox import enqueue
from studiolo.storage.sqlutil import execute_dml

_COLUMNS = (
    "id, action, action_version, input_json, surface, actor, tainted, idempotency_key, "
    "status, created_at, decided_at, decided_by, reason, result_json"
)
_INSERT_COLUMNS = f"{_COLUMNS}, run_id"


def needs_approval(spec: ActionSpec, caller: CallerContext, session: Session | None = None) -> bool:
    """Decide whether writes wait for the owner (agent caller or untrusted content involved)."""
    if not spec.gated or spec.permission is Permission.READ:
        return False
    if caller.tainted:
        return True
    if not caller.outside_principal:
        return False
    if (
        session is None
        or caller.surface is not Surface.AGENT
        or caller.run_id is None
        or spec.automatic_chat_write is None
    ):
        return True
    eligible = session.execute(
        text(
            "SELECT 1 FROM runs r JOIN chat_threads t ON t.id = r.subject "
            "WHERE r.id = :run AND r.trigger = 'chat' AND r.status = 'running' "
            "AND t.tainted = 0 AND t.deleted_at IS NULL AND t.has_had_files = 0"
        ),
        {"run": str(caller.run_id)},
    ).scalar_one_or_none()
    return eligible is None or not spec.automatic_chat_write(session)


def create_pending(
    session: Session, spec: ActionSpec, parsed: BaseModel, caller: CallerContext
) -> ApprovalRequired:
    """Persist a pending approval (one per action + idempotency key) and announce it."""
    key = caller.idempotency_key
    if key is not None:
        prior = session.execute(
            text("SELECT id, status FROM approvals WHERE action = :a AND idempotency_key = :k"),
            {"a": spec.name, "k": key},
        ).first()
        if prior is not None:
            if prior[1] == ApprovalStatus.PENDING.value:
                return ApprovalRequired(approval_id=UUID(str(prior[0])), action=spec.name)
            raise AppError(ErrorCode.CONFLICT, "this request was already decided")
    approval_id = new_id()
    session.execute(
        text(
            f"INSERT INTO approvals ({_INSERT_COLUMNS}) VALUES (:id, :a, :v, :inp, :s, :actor, "
            ":t, :k, 'pending', :c, NULL, NULL, NULL, NULL, :run)"
        ),
        {
            "id": str(approval_id), "a": spec.name, "v": spec.version,
            # Only what the caller set: for an edit, a left-out field must stay "keep", not null.
            "inp": parsed.model_dump_json(exclude_unset=True),
            "s": caller.surface.value, "actor": caller.actor,
            "t": int(caller.tainted), "k": key, "c": utc_now_iso(),
            "run": None if caller.run_id is None else str(caller.run_id),
        },
    )  # fmt: skip
    enqueue(session, "approval.requested", {"approval_id": str(approval_id), "action": spec.name})
    return ApprovalRequired(approval_id=approval_id, action=spec.name)


def _record(row: Any) -> ApprovalRecord:  # SQLAlchemy Row is loosely typed
    return ApprovalRecord(
        id=UUID(str(row[0])), action=row[1], action_version=row[2], input=json.loads(row[3]),
        surface=row[4], actor=row[5], tainted=bool(row[6]), status=ApprovalStatus(row[8]),
        created_at=row[9], decided_at=row[10], decided_by=row[11], reason=row[12],
        result=None if row[13] is None else json.loads(row[13]),
    )  # fmt: skip


def load(session: Session, approval_id: UUID) -> tuple[ApprovalRecord, str | None]:
    """Fetch one approval and its idempotency key."""
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM approvals WHERE id = :i"), {"i": str(approval_id)}
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "approval not found")
    return _record(row), row[7]


def run_of(session: Session, approval_id: UUID) -> UUID | None:
    """Return the agent run that asked for this approval, if one did."""
    row = session.execute(
        text("SELECT run_id FROM approvals WHERE id = :i"), {"i": str(approval_id)}
    ).first()
    return None if row is None or row[0] is None else UUID(str(row[0]))


def _filter(status: ApprovalStatus | None, action_prefix: str | None) -> tuple[str, dict[str, Any]]:
    clauses: list[str] = []
    params: dict[str, Any] = {}
    if status:
        clauses.append("status = :s")
        params["s"] = status.value
    if action_prefix:
        clauses.append("substr(action, 1, length(:p)) = :p")
        params["p"] = action_prefix
    return (f"WHERE {' AND '.join(clauses)}" if clauses else ""), params


def list_records(
    session: Session,
    status: ApprovalStatus | None,
    limit: int,
    action_prefix: str | None = None,
) -> list[ApprovalRecord]:
    """Approvals, newest first, optionally filtered by status and by action-name prefix."""
    where, params = _filter(status, action_prefix)
    rows = session.execute(
        text(
            f"SELECT {_COLUMNS} FROM approvals {where} "
            "ORDER BY created_at DESC, rowid DESC LIMIT :n"
        ),
        {**params, "n": limit},
    ).all()
    return [_record(r) for r in rows]


def count_records(
    session: Session,
    status: ApprovalStatus | None,
    action_prefix: str | None = None,
) -> int:
    """How many approvals match the same filters, before the limit is applied."""
    where, params = _filter(status, action_prefix)
    total = session.execute(text(f"SELECT COUNT(*) FROM approvals {where}"), params).scalar_one()
    return int(total)


def claim(
    session: Session, approval_id: UUID, status: ApprovalStatus, actor: str, reason: str | None
) -> None:
    """Move a pending approval to its final status; exactly one caller can win."""
    claimed = execute_dml(
        session,
        (
            "UPDATE approvals SET status = :s, decided_at = :d, decided_by = :a, reason = :r "
            "WHERE id = :i AND status = 'pending'"
        ),
        {"s": status.value, "d": utc_now_iso(), "a": actor, "r": reason, "i": str(approval_id)},
    )
    if claimed.rowcount != 1:
        raise AppError(ErrorCode.APPROVAL_ALREADY_DECIDED, "approval was already decided")
    enqueue(session, "approval.decided", {"approval_id": str(approval_id), "status": status.value})


def store_result(session: Session, approval_id: UUID, result_json: str) -> None:
    """Keep the output of the executed invocation next to its approval."""
    session.execute(
        text("UPDATE approvals SET result_json = :r WHERE id = :i"),
        {"r": result_json, "i": str(approval_id)},
    )


def _describable(ctx: ActionContext, record: ApprovalRecord) -> tuple[Previewer, BaseModel] | None:
    """Return the action's describer and the held input, or None when it cannot say."""
    previewer = ctx.kernel.registry.preview_of(record.action)
    if previewer is None:
        return None
    spec = ctx.kernel.registry.get(record.action)
    try:
        return previewer, spec.input_model.model_validate(record.input)
    except ValidationError:
        return None  # the stored input no longer fits; the card falls back to the plain input


def with_summaries(ctx: ActionContext, records: list[ApprovalRecord]) -> list[ApprovalRecord]:
    """Return the same records, each saying in words what it asks. Cheap: no text is compared."""
    out: list[ApprovalRecord] = []
    for record in records:
        found = _describable(ctx, record)
        summary = None if found is None else found[0].summary(ctx, found[1])
        out.append(record.model_copy(update={"summary": summary}))
    return out


def with_preview(ctx: ActionContext, record: ApprovalRecord) -> ApprovalRecord:
    """Return one record with its summary and what it would change, field by field."""
    found = _describable(ctx, record)
    if found is None:
        return record
    previewer, parsed = found
    preview = previewer.preview(ctx, parsed, record.status is ApprovalStatus.PENDING)
    return record.model_copy(update={"summary": preview.summary, "preview": preview})
