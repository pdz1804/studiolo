"""Optional vector search: an embedder, chunk vectors that record their model, and hybrid ranking.

Every stored vector carries `embedding_model_id`, `dim` and `normalization` (ADR 0008). Ranking
only compares vectors of the current model, so a model change never mixes spaces silently; stale
chunks simply stop matching until they are embedded again.
"""

import importlib
import json
import logging
import math
import os
import threading
from array import array
from typing import Any, Literal, Protocol

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import utc_now_iso
from studiolo.storage.onnx_runtime import import_onnxruntime
from studiolo.storage.sqlutil import execute_dml

log = logging.getLogger(__name__)
EMBEDDING_MODEL_ENV = "STUDIOLO_EMBEDDING_MODEL"
SEARCH_BY_MEANING_KEY = "settings.search_by_meaning"
NORMALIZATION = "l2"
Origin = Literal["keyword", "vector", "both"]
RRF_K = 60  # reciprocal-rank-fusion constant: higher flattens the gap between ranks


class Embedder(Protocol):
    """Turns texts into unit-length vectors of one fixed model and dimension."""

    @property
    def model_id(self) -> str:
        """Stable identifier stored next to every vector."""
        ...

    def embed(self, texts: list[str]) -> list[list[float]]:
        """Embed texts, L2-normalized, in order."""
        ...


def _unit(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


def _import_fastembed() -> Any:
    """Import the optional extra, which runs on ONNX Runtime and creates its own sessions."""
    import_onnxruntime()
    return importlib.import_module("fastembed")


class FastEmbedder:
    """Local ONNX embeddings through the optional `fastembed` extra (loaded on first use)."""

    def __init__(self, model_name: str) -> None:
        """Remember the model; nothing is downloaded or loaded yet."""
        self._name = model_name
        self._model: Any = None
        self._lock = threading.Lock()

    @property
    def model_id(self) -> str:
        """The fastembed model name."""
        return self._name

    def embed(self, texts: list[str]) -> list[list[float]]:
        """Embed texts with the local model."""
        with self._lock:
            if self._model is None:
                module = _import_fastembed()
                self._model = module.TextEmbedding(model_name=self._name)
            vectors: list[Any] = list(self._model.embed(texts))
            return [_unit([float(x) for x in v]) for v in vectors]


def embedder_from_env() -> Embedder | None:
    """Build the configured embedder, or None (keyword-only) when unset or fastembed is absent."""
    name = os.environ.get(EMBEDDING_MODEL_ENV, "").strip()
    if not name:
        return None
    try:
        _import_fastembed()  # availability probe only
    except ImportError:
        log.warning("%s is set but the 'embeddings' extra is not installed", EMBEDDING_MODEL_ENV)
        return None
    return FastEmbedder(name)


def pack(vector: list[float]) -> bytes:
    """Serialize a vector as float32."""
    return array("f", vector).tobytes()


def unpack(blob: bytes) -> list[float]:
    """Inverse of `pack`."""
    values = array("f")
    values.frombytes(blob)
    return list(values)


def pending_chunks(session: Session, model_id: str, limit: int) -> list[tuple[int, str]]:
    """Chunks of live notes that lack a vector of `model_id`: (chunk id, text)."""
    rows = session.execute(
        text(
            "SELECT c.id, c.text FROM chunks c JOIN notes n ON n.id = c.note_id "
            "WHERE n.deleted_at IS NULL AND (c.vector IS NULL OR c.embedding_model_id IS NOT :m) "
            "ORDER BY c.id LIMIT :n"
        ),
        {"m": model_id, "n": limit},
    ).all()
    return [(int(r[0]), str(r[1])) for r in rows]


def store_vectors(
    session: Session, model_id: str, chunks: list[tuple[int, str]], vectors: list[list[float]]
) -> int:
    """Save vectors with their model, dim and normalization; returns how many rows were updated.

    A row only updates while its text is unchanged, so a chunk edited meanwhile is skipped (it is
    pending again with its new text).
    """
    stored = 0
    for (chunk_id, chunk_text), vector in zip(chunks, vectors, strict=True):
        result = execute_dml(
            session,
            "UPDATE chunks SET embedding_model_id = :m, dim = :d, normalization = :n, "
            "vector = :v WHERE id = :i AND text = :t",
            {"m": model_id, "d": len(vector), "n": NORMALIZATION, "v": pack(vector),
             "i": chunk_id, "t": chunk_text},
        )  # fmt: skip
        stored += int(result.rowcount)
    return stored


def vector_rank(
    session: Session, embedder: Embedder, query: str, limit: int
) -> list[tuple[str, float]]:
    """Live notes ranked by their best-matching chunk (cosine on unit vectors)."""
    query_vector = embedder.embed([query])[0]
    rows = session.execute(
        text(
            "SELECT c.note_id, c.vector FROM chunks c JOIN notes n ON n.id = c.note_id "
            "WHERE n.deleted_at IS NULL AND c.embedding_model_id = :m AND c.dim = :d "
            "AND c.vector IS NOT NULL"
        ),
        {"m": embedder.model_id, "d": len(query_vector)},
    ).all()
    best: dict[str, float] = {}
    for note_id, blob in rows:
        score = sum(a * b for a, b in zip(query_vector, unpack(blob), strict=False))
        if score > best.get(str(note_id), -2.0):
            best[str(note_id)] = score
    return sorted(best.items(), key=lambda item: item[1], reverse=True)[:limit]


def search_by_meaning_enabled(session: Session) -> bool:
    """Whether the owner turned on search by meaning; off by default."""
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"),
        {"key": SEARCH_BY_MEANING_KEY},
    ).scalar_one_or_none()
    if raw is None:
        return False
    try:
        return json.loads(str(raw)) is True
    except ValueError:
        log.warning("the saved search setting could not be read; using keyword search")
        return False


def set_search_by_meaning(session: Session, enabled: bool) -> None:
    """Save whether notes are searched by meaning."""
    session.execute(
        text(
            "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
            "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
            "updated = excluded.updated"
        ),
        {"key": SEARCH_BY_MEANING_KEY, "value": json.dumps(enabled), "now": utc_now_iso()},
    )


def fuse(
    keyword_ids: list[str], vector_ids: list[str], limit: int
) -> list[tuple[str, float, Origin]]:
    """Reciprocal rank fusion of two rankings: (note id, score, 'keyword' | 'vector' | 'both')."""
    scores: dict[str, float] = {}
    for ranking in (keyword_ids, vector_ids):
        for rank, note_id in enumerate(ranking):
            scores[note_id] = scores.get(note_id, 0.0) + 1.0 / (RRF_K + rank + 1)
    fused: list[tuple[str, float, Origin]] = []
    for note_id, score in sorted(scores.items(), key=lambda item: item[1], reverse=True)[:limit]:
        in_kw, in_vec = note_id in keyword_ids, note_id in vector_ids
        origin: Origin = "both" if in_kw and in_vec else "keyword" if in_kw else "vector"
        fused.append((note_id, score, origin))
    return fused
