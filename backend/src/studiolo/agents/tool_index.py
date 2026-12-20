"""The tool index: every tool's texts as vectors, kept in a file that ships with the app.

Each entry stores a fingerprint of the texts it was made from, and the file names its model
(ADR 0008). Freshness is judged by fingerprint, never by comparing vectors: the same model gives
slightly different numbers on different processors.
"""

import base64
import functools
import hashlib
import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from studiolo.agents.tool_guides import SKILL_OPENER, ToolGuide
from studiolo.contracts.settings import ToolCheckScore
from studiolo.storage.embeddings import Embedder

log = logging.getLogger(__name__)
INDEX_PATH = Path(__file__).resolve().parent.parent / "system" / "tool_index.json"
SCORE_PATH = Path(__file__).resolve().parent.parent / "system" / "tool_check.json"
NEAREST = 3
Vectors = np.ndarray[Any, np.dtype[np.float32]]


@dataclass(frozen=True)
class ToolIndex:
    """Vectors per tool id, all from one model."""

    model_id: str
    fingerprints: dict[str, str]
    vectors: dict[str, Vectors]


def fingerprint(guide: ToolGuide) -> str:
    """Identify the exact texts an entry was built from."""
    return hashlib.sha256("\n".join(guide.for_index()).encode()).hexdigest()[:16]


def build(embedder: Embedder, guides: dict[str, ToolGuide]) -> dict[str, Any]:
    """Embed every guide into the JSON document stored on disk."""
    entries: dict[str, Any] = {}
    for tool_id, guide in sorted(guides.items()):
        if tool_id == SKILL_OPENER:
            continue  # shown together with the skills it opens, never searched for
        vectors = np.asarray(embedder.embed(guide.for_index()), dtype=np.float16)
        entries[tool_id] = {
            "fingerprint": fingerprint(guide),
            "vectors": [base64.b64encode(v.tobytes()).decode() for v in vectors],
        }
    return {"model": embedder.model_id, "entries": entries}


def render(document: dict[str, Any]) -> str:
    """Serialize the index with one vector per line, so a diff shows which tool changed."""
    return json.dumps(document, indent=1) + "\n"


def parse(text: str) -> ToolIndex:
    """Read an index document."""
    document: dict[str, Any] = json.loads(text)
    entries: dict[str, Any] = document["entries"]
    return ToolIndex(
        model_id=str(document["model"]),
        fingerprints={i: str(e["fingerprint"]) for i, e in entries.items()},
        vectors={
            i: np.stack(
                [np.frombuffer(base64.b64decode(v), dtype=np.float16) for v in e["vectors"]]
            ).astype(np.float32)
            for i, e in entries.items()
        },
    )


@functools.cache
def load_index() -> ToolIndex:
    """Load the index that ships with the app."""
    return parse(INDEX_PATH.read_text(encoding="utf-8"))


def load_score() -> ToolCheckScore | None:
    """Read the saved tool check score, or None when it is missing or unreadable."""
    try:
        if not SCORE_PATH.is_file():
            return None
        return ToolCheckScore.model_validate_json(SCORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        log.warning("the saved tool check score could not be read")
        return None


def stale_entries(index: ToolIndex, guides: dict[str, ToolGuide], model_id: str) -> list[str]:
    """Name what no longer matches the guides or the model."""
    if index.model_id != model_id:
        return [f"built with {index.model_id}, the app uses {model_id}"]
    wanted = {i: fingerprint(g) for i, g in guides.items() if i != SKILL_OPENER}
    return sorted(
        i
        for i in wanted.keys() | index.fingerprints.keys()
        if wanted.get(i) != index.fingerprints.get(i)
    )


def rank(questions: Vectors, candidates: dict[str, Vectors]) -> list[str]:
    """Order candidates by how close their nearest texts are to any of the questions.

    The mean of the few nearest texts, not the single nearest: one example that happens to share a
    subject ("bread") must not beat a tool whose examples share the request ("add a comment").
    """
    scores = {
        i: float(np.sort((questions @ v.T).max(axis=0))[-NEAREST:].mean())
        for i, v in candidates.items()
    }
    return sorted(scores, key=lambda i: (-scores[i], i))
