"""The one way to load ONNX Runtime, so that every user of it limits its telemetry."""

import importlib
from typing import Any


def import_onnxruntime() -> Any:
    """Import ONNX Runtime and turn off the telemetry it lets an app turn off.

    Official builds have telemetry on by default, and the call exists only after the import, so the
    library may already have emitted a start-up event. Call this before creating any session.
    """
    ort: Any = importlib.import_module("onnxruntime")
    ort.disable_telemetry_events()
    return ort
