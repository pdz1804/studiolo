"""The single invoke path every surface uses.

surface check -> input validation -> idempotency -> precheck -> approval gate -> handler in one
transaction (events go to the outbox) -> commit -> relay.
"""

import hashlib
import logging
from dataclasses import dataclass

from pydantic import BaseModel, ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from studiolo.contracts.approvals import ApprovalRequired
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.permissions import Permission
from studiolo.kernel import approvals
from studiolo.kernel.context import ActionContext, CallerContext
from studiolo.kernel.kernel import Kernel
from studiolo.kernel.registry import ActionSpec
from studiolo.storage.uow import UnitOfWork

log = logging.getLogger(__name__)
MAX_KEY_LENGTH = 200


@dataclass
class InvokeResult:
    """Either the action's output or the approval that now holds it."""

    output: BaseModel | None = None
    approval: ApprovalRequired | None = None
    replayed: bool = False


def _parse_input(spec: ActionSpec, raw: object) -> BaseModel:
    if isinstance(raw, spec.input_model):
        return raw
    try:
        return spec.input_model.model_validate(raw)
    except ValidationError as exc:
        detail = "; ".join(
            f"{'.'.join(str(p) for p in e['loc']) or 'input'}: {e['msg']}" for e in exc.errors()
        )
        raise AppError(ErrorCode.INVALID_INPUT, detail) from exc


def _input_hash(parsed: BaseModel) -> str:
    return hashlib.sha256(parsed.model_dump_json().encode()).hexdigest()


def run_in_uow(
    kernel: Kernel,
    uow: UnitOfWork,
    spec: ActionSpec,
    parsed: BaseModel,
    caller: CallerContext,
    *,
    approved: bool = False,
) -> InvokeResult:
    """Idempotency, precheck, gate and handler inside an already-open unit of work."""
    key = caller.idempotency_key
    digest = _input_hash(parsed)
    if key is not None:
        row = uow.session.execute(
            text("SELECT action, input_hash, result_json FROM idempotency_keys WHERE key = :k"),
            {"k": key},
        ).first()
        if row is not None:
            if row[0] != spec.name or row[1] != digest:
                raise AppError(
                    ErrorCode.IDEMPOTENCY_CONFLICT, "key was used for a different request"
                )
            stored = spec.output_model.model_validate_json(row[2])
            return InvokeResult(output=stored, replayed=True)
    if not approved and spec.precheck is not None:
        spec.precheck(parsed)
    if not approved and approvals.needs_approval(spec, caller, uow.session):
        return InvokeResult(approval=approvals.create_pending(uow.session, spec, parsed, caller))
    output = spec.handler(ActionContext(caller, kernel, uow), parsed)
    if not isinstance(output, spec.output_model):
        raise AppError(ErrorCode.INTERNAL, f"action {spec.name} returned the wrong type")
    if key is not None:
        uow.session.execute(
            text("INSERT INTO idempotency_keys VALUES (:k, :a, :h, :r, :c)"),
            {
                "k": key,
                "a": spec.name,
                "h": digest,
                "r": output.model_dump_json(),
                "c": utc_now_iso(),
            },
        )
    return InvokeResult(output=output)


def invoke(kernel: Kernel, name: str, raw_input: object, caller: CallerContext) -> InvokeResult:
    """Run action `name` for `caller`; the same code path serves ui, agent, mcp and cli."""
    spec = kernel.registry.get(name)
    if caller.surface not in spec.surfaces:
        raise AppError(
            ErrorCode.SURFACE_NOT_EXPOSED, f"{name} is not exposed on the {caller.surface} surface"
        )
    parsed = _parse_input(spec, raw_input)
    key = caller.idempotency_key
    if key is not None and not spec.idempotent:
        raise AppError(ErrorCode.INVALID_INPUT, f"{name} does not accept an idempotency key")
    if key is not None and not 0 < len(key) <= MAX_KEY_LENGTH:
        raise AppError(ErrorCode.INVALID_INPUT, f"idempotency key must be 1-{MAX_KEY_LENGTH} chars")
    # Two racing calls with one key: the loser hits the primary key; its retry replays the winner.
    try:
        result = _run_once(kernel, spec, parsed, caller)
    except IntegrityError as exc:
        # Defence in depth: the write lock already serializes, so only a lost idempotency-key
        # insert is retried (it then replays the stored result). Anything else is a real bug.
        if caller.idempotency_key is None or "idempotency_keys" not in str(exc.orig):
            raise
        result = _run_once(kernel, spec, parsed, caller)
    _relay_quietly(kernel)
    return result


def _run_once(
    kernel: Kernel, spec: ActionSpec, parsed: BaseModel, caller: CallerContext
) -> InvokeResult:
    # Anything that can write (or records an idempotency key) takes the write lock before it
    # checks anything, so racing callers queue instead of both passing the same check.
    writes = spec.permission is not Permission.READ or caller.idempotency_key is not None
    with kernel.uow(write=writes) as uow:
        return run_in_uow(kernel, uow, spec, parsed, caller)


def _relay_quietly(kernel: Kernel) -> None:
    """Relay after commit; a failure leaves rows in the outbox for the next relay."""
    try:
        kernel.bus.relay()
    except Exception:
        log.exception("outbox relay failed; events stay queued")
