"""Capture actions: submit a page, read its progress, and manage the ones that failed."""

from studiolo.contracts.capture import (
    CaptureGetInput,
    CaptureListInput,
    CaptureListOutput,
    CaptureSourceOutput,
    CaptureStatus,
    CaptureSubmitInput,
    CaptureSubmitOutput,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.capture import snapshots
from studiolo.modules.capture.fetch import check_url_syntax

QUEUED_TOPIC = "capture.queued"
RETRIED_TOPIC = "capture.retried"
WAITING_TOPIC = "capture.waiting_for_budget"
DISMISSED_TOPIC = "capture.dismissed"
UNDISMISSED_TOPIC = "capture.undismissed"
HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_capture_actions(registry: ActionRegistry) -> None:
    """Register the capture actions."""

    @registry.action(
        name="capture.submit", input=CaptureSubmitInput, output=CaptureSubmitOutput,
        permission=Permission.WRITE, surfaces=HUMAN | {Surface.MCP},
    )  # fmt: skip
    def submit(ctx: ActionContext, data: CaptureSubmitInput) -> CaptureSubmitOutput:
        """Queue a web page for capture; it is fetched, stored as untrusted and distilled."""
        # Fails fast on file://, javascript: and malformed URLs. Addresses (private, loopback) are
        # judged by the fetcher, the only place that can allow loopback (tests inject it).
        check_url_syntax(data.url)
        snapshot_id = snapshots.create_queued(ctx.session, data.url, ctx.caller.run_id)
        ctx.emit(QUEUED_TOPIC, {"snapshot_id": str(snapshot_id)})
        return CaptureSubmitOutput(snapshot_id=snapshot_id, status="queued")

    @registry.action(
        name="capture.get", input=CaptureGetInput, output=CaptureStatus,
        permission=Permission.READ, surfaces=HUMAN | {Surface.MCP},
    )  # fmt: skip
    def get(ctx: ActionContext, data: CaptureGetInput) -> CaptureStatus:
        """Where a capture stands: fetch state, the Distill run and its drafts."""
        return snapshots.get_status(ctx.session, data.snapshot_id)

    @registry.action(
        name="capture.source", input=CaptureGetInput, output=CaptureSourceOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def source(ctx: ActionContext, data: CaptureGetInput) -> CaptureSourceOutput:
        """Return the stored page text of a capture, for the owner to read beside its draft."""
        return snapshots.read_source(ctx.session, data.snapshot_id)

    @registry.action(
        name="capture.list", input=CaptureListInput, output=CaptureListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def list_failed(ctx: ActionContext, data: CaptureListInput) -> CaptureListOutput:
        """List captures that did not work, or the ones the owner dismissed, newest first."""
        found = snapshots.list_failed(ctx.session, dismissed=data.filter == "dismissed")
        return CaptureListOutput(captures=found, total=len(found))

    @registry.action(
        name="capture.retry", input=CaptureGetInput, output=CaptureStatus,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def retry(ctx: ActionContext, data: CaptureGetInput) -> CaptureStatus:
        """Re-queue a failed capture from the step that failed.

        A capture that is not failed
        (already retried, or done) is returned unchanged, so a double click does nothing twice.
        """
        snapshots.get_status(ctx.session, data.snapshot_id)  # NOT_FOUND for an unknown id
        step = snapshots.retry(ctx.session, data.snapshot_id)
        if step is not None:
            ctx.emit(RETRIED_TOPIC, {"snapshot_id": str(data.snapshot_id), "step": step})
        return snapshots.get_status(ctx.session, data.snapshot_id)

    def _set_dismissed(ctx: ActionContext, data: CaptureGetInput, dismissed: bool) -> CaptureStatus:
        current = snapshots.get_status(ctx.session, data.snapshot_id)
        if current.status != "failed":
            raise AppError(ErrorCode.CONFLICT, "only a capture that failed can be dismissed")
        if snapshots.set_dismissed(ctx.session, data.snapshot_id, dismissed):
            topic = DISMISSED_TOPIC if dismissed else UNDISMISSED_TOPIC
            ctx.emit(topic, {"snapshot_id": str(data.snapshot_id)})
        return snapshots.get_status(ctx.session, data.snapshot_id)

    @registry.action(
        name="capture.dismiss", input=CaptureGetInput, output=CaptureStatus,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def dismiss(ctx: ActionContext, data: CaptureGetInput) -> CaptureStatus:
        """Hide a failed capture from To review; `capture.undismiss` brings it back."""
        return _set_dismissed(ctx, data, True)

    @registry.action(
        name="capture.undismiss", input=CaptureGetInput, output=CaptureStatus,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def undismiss(ctx: ActionContext, data: CaptureGetInput) -> CaptureStatus:
        """Bring a dismissed capture back into To review."""
        return _set_dismissed(ctx, data, False)
