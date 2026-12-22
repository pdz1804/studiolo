"""The kernel's own actions: system info, approvals and vault reindex (ui + cli only)."""

import sys
from pathlib import Path
from typing import Literal

from platformdirs import user_data_dir
from pydantic import ValidationError

from studiolo import __version__
from studiolo.contracts.approvals import (
    ApprovalDecideInput,
    ApprovalDecideOutput,
    ApprovalGetInput,
    ApprovalRecord,
    ApprovalsListInput,
    ApprovalsListOutput,
    ApprovalStatus,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.system import (
    ConnectInfoInput,
    ConnectInfoOutput,
    ReindexInput,
    ReindexOutput,
    SystemInfoInput,
    SystemInfoOutput,
)
from studiolo.kernel import approvals
from studiolo.kernel.context import ActionContext, CallerContext
from studiolo.kernel.invoke import run_in_uow
from studiolo.kernel.registry import ActionRegistry
from studiolo.storage.reindex import reindex

HUMAN_SURFACES = frozenset({Surface.UI, Surface.CLI})


def _connect_command() -> tuple[str, list[str], Literal["frozen", "source"]]:
    if getattr(sys, "frozen", False):
        program = str(Path(sys.executable).resolve())
        return program, [program], "frozen"
    project = Path(__file__).resolve().parents[3]
    args = ["run", "--project", str(project), "studiolo"]
    return " ".join(["uv", *args]), ["uv", *args], "source"


def register_system_actions(registry: ActionRegistry) -> None:
    """Register the kernel's actions; call explicitly so an empty registry stays possible."""

    @registry.action(
        name="system.info", input=SystemInfoInput, output=SystemInfoOutput,
        permission=Permission.READ, surfaces=HUMAN_SURFACES,
    )  # fmt: skip
    def system_info(ctx: ActionContext, _: SystemInfoInput) -> SystemInfoOutput:
        """Report version, schema revision and vector-search availability."""
        vector = ctx.kernel.db.vector
        embedder = ctx.kernel.embedder
        return SystemInfoOutput(
            version=__version__,
            schema_revision=ctx.kernel.schema_revision(),
            vector_search=vector.available,
            vector_detail=vector.detail,
            search_mode="hybrid" if embedder is not None else "keyword",
            embedding_model=None if embedder is None else embedder.model_id,
            vault_path=str(ctx.kernel.home.vault_dir),
            action_count=len(ctx.kernel.registry.names()),
        )

    @registry.action(
        name="system.connect.info", input=ConnectInfoInput, output=ConnectInfoOutput,
        permission=Permission.READ, surfaces=HUMAN_SURFACES,
    )  # fmt: skip
    def system_connect_info(ctx: ActionContext, _: ConnectInfoInput) -> ConnectInfoOutput:
        """Report the command and non-default data folder an outside coding agent should use."""
        command, argv, install = _connect_command()
        default_root = Path(user_data_dir("studiolo", appauthor=False))
        is_default = ctx.kernel.home.root.resolve() == default_root.resolve()
        return ConnectInfoOutput(
            command=command,
            argv=argv,
            install=install,
            data_dir=None if is_default else str(ctx.kernel.home.root),
        )

    @registry.action(
        name="approvals.list", input=ApprovalsListInput, output=ApprovalsListOutput,
        permission=Permission.READ, surfaces=HUMAN_SURFACES,
    )  # fmt: skip
    def approvals_list(ctx: ActionContext, data: ApprovalsListInput) -> ApprovalsListOutput:
        """List approval requests, newest first."""
        records = approvals.list_records(ctx.session, data.status, data.limit, data.action_prefix)
        total = approvals.count_records(ctx.session, data.status, data.action_prefix)
        return ApprovalsListOutput(approvals=approvals.with_summaries(ctx, records), total=total)

    @registry.action(
        name="approvals.get", input=ApprovalGetInput, output=ApprovalRecord,
        permission=Permission.READ, surfaces=HUMAN_SURFACES,
    )  # fmt: skip
    def approvals_get(ctx: ActionContext, data: ApprovalGetInput) -> ApprovalRecord:
        """Read one approval request with what it would change."""
        record, _ = approvals.load(ctx.session, data.approval_id)
        return approvals.with_preview(ctx, record)

    @registry.action(
        name="approvals.decide", input=ApprovalDecideInput, output=ApprovalDecideOutput,
        permission=Permission.WRITE, surfaces=HUMAN_SURFACES, gated=False,
    )  # fmt: skip
    def approvals_decide(ctx: ActionContext, data: ApprovalDecideInput) -> ApprovalDecideOutput:
        """Approve (runs the held invocation exactly once) or deny a pending approval."""
        if ctx.caller.tainted:
            raise AppError(
                ErrorCode.TAINTED_CONTEXT, "approvals cannot be decided from tainted context"
            )
        record, key = approvals.load(ctx.session, data.approval_id)
        if data.decision == "deny":
            approvals.claim(
                ctx.session, record.id, ApprovalStatus.DENIED, ctx.caller.actor, data.reason
            )
            return ApprovalDecideOutput(approval_id=record.id, status=ApprovalStatus.DENIED)
        spec = ctx.kernel.registry.get(record.action)
        if spec.version != record.action_version:
            raise AppError(ErrorCode.APPROVAL_STALE, "the action changed since this was requested")
        surface = Surface(record.surface)
        if surface not in spec.surfaces:
            raise AppError(ErrorCode.APPROVAL_STALE, "the action is no longer exposed there")
        try:
            parsed = spec.input_model.model_validate(record.input)
        except ValidationError as exc:
            raise AppError(
                ErrorCode.APPROVAL_STALE, "the stored input no longer fits the action"
            ) from exc
        # The claim and the execution share this transaction: if the handler fails, the approval
        # stays pending; if it succeeds, a second approve finds the row already claimed.
        approvals.claim(
            ctx.session, record.id, ApprovalStatus.APPROVED, ctx.caller.actor, data.reason
        )
        held = CallerContext(
            surface=surface, actor=record.actor, tainted=record.tainted, idempotency_key=key,
            run_id=approvals.run_of(ctx.session, record.id),
        )  # fmt: skip
        result = run_in_uow(ctx.kernel, ctx.uow, spec, parsed, held, approved=True)
        assert result.output is not None  # approved=True never returns an approval
        approvals.store_result(ctx.session, record.id, result.output.model_dump_json())
        return ApprovalDecideOutput(
            approval_id=record.id,
            status=ApprovalStatus.APPROVED,
            result=result.output.model_dump(mode="json"),
        )

    @registry.action(
        name="vault.reindex", input=ReindexInput, output=ReindexOutput,
        permission=Permission.DANGEROUS, surfaces=HUMAN_SURFACES,
    )  # fmt: skip
    def vault_reindex(ctx: ActionContext, data: ReindexInput) -> ReindexOutput:
        """Rebuild the notes index from the vault files (refuses to empty it without force)."""
        report = reindex(ctx.kernel.vault, ctx.uow, force=data.force)
        ctx.emit("vault.reindexed", {"added": report.added, "removed": report.removed})
        return report
