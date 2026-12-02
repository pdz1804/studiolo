"""Capture module: URL in, readable snapshot and a Distill run out.

`capture.submit` only queues the work in its own transaction; the pipeline (network + agent) runs
in `pipeline.CapturePipeline`, driven by `pipeline.CaptureWorker` in the server or inline
in the CLI.
"""

from studiolo.modules.capture.actions import QUEUED_TOPIC, register_capture_actions

__all__ = ["QUEUED_TOPIC", "register_capture_actions"]
