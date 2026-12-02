"""Capture actions: `capture.submit` queues a page, `capture.get` reports its progress."""

from studiolo.contracts.capture import (
    CaptureGetInput,
    CaptureStatus,
    CaptureSubmitInput,
    CaptureSubmitOutput,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.capture import snapshots
from studiolo.modules.capture.fetch import check_url_syntax

QUEUED_TOPIC = "capture.queued"
HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_capture_actions(registry: ActionRegistry) -> None:
    """Register `capture.submit` and `capture.get`."""

    @registry.action(
        name="capture.submit", input=CaptureSubmitInput, output=CaptureSubmitOutput,
        permission=Permission.WRITE, surfaces=HUMAN | {Surface.MCP},
    )  # fmt: skip
    def submit(ctx: ActionContext, data: CaptureSubmitInput) -> CaptureSubmitOutput:
        """Queue a web page for capture; it is fetched, stored as untrusted and distilled."""
        # Fails fast on file://, javascript: and malformed URLs. Addresses (private, loopback) are
        # judged by the fetcher, the only place that can allow loopback (tests inject it).
        check_url_syntax(data.url)
        snapshot_id = snapshots.create_queued(ctx.session, data.url)
        ctx.emit(QUEUED_TOPIC, {"snapshot_id": str(snapshot_id)})
        return CaptureSubmitOutput(snapshot_id=snapshot_id, status="queued")

    @registry.action(
        name="capture.get", input=CaptureGetInput, output=CaptureStatus,
        permission=Permission.READ, surfaces=HUMAN | {Surface.MCP},
    )  # fmt: skip
    def get(ctx: ActionContext, data: CaptureGetInput) -> CaptureStatus:
        """Where a capture stands: fetch state, the Distill run and its drafts."""
        return snapshots.get_status(ctx.session, data.snapshot_id)
