"""Every path that loads ONNX Runtime turns its telemetry off before a session exists."""

import importlib
import os
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from studiolo.storage import embeddings, local_model


def test_telemetry_is_off_before_the_local_model_is_loaded(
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


def test_telemetry_is_off_before_fastembed_is_imported_or_builds_a_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    def model(**_: object) -> object:
        events.append("model")
        return SimpleNamespace(embed=lambda texts: [[1.0] for _ in texts])

    runtime = SimpleNamespace(disable_telemetry_events=lambda: events.append("disabled"))

    def fake_import(name: str) -> object:
        if name == "onnxruntime":
            assert os.environ.get("ORT_DISABLE_TELEMETRY") == "1"
            return runtime
        events.append(f"import {name}")
        return SimpleNamespace(TextEmbedding=model)

    monkeypatch.delenv("ORT_DISABLE_TELEMETRY", raising=False)
    monkeypatch.setattr(importlib, "import_module", fake_import)
    monkeypatch.setenv(embeddings.EMBEDDING_MODEL_ENV, "a-model")

    embedder = embeddings.embedder_from_env()
    assert embedder is not None
    assert events == ["disabled", "import fastembed"]

    events.clear()
    assert embedder.embed(["note"]) == [[1.0]]
    assert events == ["disabled", "import fastembed", "model"]
