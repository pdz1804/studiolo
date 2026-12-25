"""The local model's runtime library is told not to send telemetry."""

import importlib
import os
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from studiolo.storage import local_model


def test_telemetry_is_off_before_the_model_is_loaded(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    events: list[str] = []

    def session(*_: object, **__: object) -> object:
        events.append("session")
        raise RuntimeError("stop here")

    runtime = SimpleNamespace(
        disable_telemetry_events=lambda: events.append("disabled"),
        SessionOptions=MagicMock,
        InferenceSession=session,
    )

    def fake_import(name: str) -> object:
        if name != "onnxruntime":
            return MagicMock()
        events.append(f"imported with {os.environ.get('ORT_DISABLE_TELEMETRY')}")
        return runtime

    monkeypatch.delenv("ORT_DISABLE_TELEMETRY", raising=False)
    monkeypatch.setattr(importlib, "import_module", fake_import)
    monkeypatch.setattr(local_model, "FILES", ())

    with pytest.raises(RuntimeError, match="stop here"):
        local_model.LocalEmbedder(tmp_path).embed(["note"])

    assert events == ["imported with 1", "disabled", "session"]
