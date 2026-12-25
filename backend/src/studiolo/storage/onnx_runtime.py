"""The one way to load ONNX Runtime, so that every user of it limits its telemetry."""

import importlib
import os
from typing import Any


def import_onnxruntime() -> Any:
    """Import ONNX Runtime and turn off the telemetry it lets an app turn off.

    Official builds have telemetry on by default, and the call exists only after the import, so the
    library may already have emitted a start-up event. Call this before creating any session.
    """
    # Read before the library starts, on macOS and Linux builds only, where it stops more than the
    # call below does. The Windows build does not read it.
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    ort: Any = importlib.import_module("onnxruntime")
    ort.disable_telemetry_events()
    return ort
