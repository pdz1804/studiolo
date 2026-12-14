"""Build the tool index, or check that the assistant finds the right tools.

    uv run python evals/tool_check.py index    rebuild system/tool_index.json after a guide changed
    uv run python evals/tool_check.py check    fail unless everything below holds

`check` wants: a guide for every tool and skill, an index built from those exact guides, at least
five test questions each, and the right tool loaded for at least 95% of the questions. It runs the
same model and the same picking code as the app.
"""

import io
import json
import logging
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

from studiolo.agents import tool_index
from studiolo.agents.skills import system_skills
from studiolo.agents.tool_guides import (
    SKILL_OPENER,
    SKILL_PREFIX,
    ToolGuide,
    guide_problems,
    load_guides,
)
from studiolo.agents.tool_picker import pick
from studiolo.api.app import default_registry
from studiolo.contracts.permissions import Surface
from studiolo.storage.local_model import LocalEmbedder, download, model_dir
from studiolo.storage.paths import StudioloHome

PASS = 0.95
MIN_QUESTIONS = 5
QUESTIONS = Path(__file__).parent / "tool_questions.json"


def embedder() -> LocalEmbedder:
    """Return the app's own model, downloading it on first use."""
    folder = model_dir(StudioloHome.resolve())
    local = LocalEmbedder(folder)
    if not local.ready():
        print(f"downloading the local model (about 120 MB) to {folder}")
        while not download(folder):  # another Studiolo is fetching it; take over once it is done
            time.sleep(2)
    return local


def question_problems(questions: list[dict[str, Any]], guides: dict[str, ToolGuide]) -> list[str]:
    """Say which tools lack test questions, and which questions would give the answer away."""
    counts = Counter(q["want"] for q in questions)
    problems = [
        f"{i}: has {counts[i]} test questions, needs {MIN_QUESTIONS}"
        for i in sorted(guides)
        if i != SKILL_OPENER and counts[i] < MIN_QUESTIONS
    ]
    problems += [f"unknown tool in a question: {i}" for i in sorted(counts.keys() - guides.keys())]
    examples = {e.casefold() for g in guides.values() for e in g.examples}
    problems += [
        f"this question is also an example: {q['q']}"
        for q in questions
        if q["q"].casefold() in examples
    ]
    return problems


def score(questions: list[dict[str, Any]], local: LocalEmbedder) -> tuple[float, list[str]]:
    """Return the share of questions whose tool was loaded, and the misses."""
    index = tool_index.load_index()
    granted = [a.name for a in default_registry().for_surface(Surface.AGENT)]
    texts = {s.id: s.manifest.description for s in system_skills() if s.manifest}
    misses: list[str] = []
    for item in questions:
        picks = pick(local, index, [item["q"]], granted, texts)
        loaded = set(picks.tools) | {SKILL_PREFIX + s for s in picks.skills}
        if not loaded & {item["want"], *item.get("also", [])}:
            misses.append(f"{item['want']}: {item['q']}")
    return 1 - len(misses) / len(questions), misses


def utf8_output() -> None:
    """Print UTF-8 even when Windows gives a piped console its ANSI code page."""
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")


def main() -> int:
    """Run the command named on the command line."""
    utf8_output()
    logging.basicConfig(level=logging.ERROR)
    command = sys.argv[1] if len(sys.argv) > 1 else "check"
    path = Path(sys.argv[2]) if len(sys.argv) > 2 else QUESTIONS
    guides, local = load_guides(), embedder()
    if command == "index":
        text = tool_index.render(tool_index.build(local, guides))
        tool_index.INDEX_PATH.write_text(text, encoding="utf-8", newline="\n")
        print(f"wrote {tool_index.INDEX_PATH.name}: {len(guides) - 1} tools and skills")
        return 0
    problems = guide_problems(default_registry(), guides)
    stale = tool_index.stale_entries(tool_index.load_index(), guides, local.model_id)
    problems += [f"{i}: the index is out of date, run `pnpm tools:index`" for i in stale]
    questions: list[dict[str, Any]] = [
        q for q in json.loads(path.read_text(encoding="utf-8")) if q["want"] != "none"
    ]
    problems += question_problems(questions, guides)
    if problems:
        print("\n".join(f"  {p}" for p in problems))
        return 1
    share, misses = score(questions, local)
    print(f"right tool loaded: {share:.1%} of {len(questions)} questions (needs {PASS:.0%})")
    print("\n".join(f"  missed {m}" for m in misses))
    return 0 if share >= PASS else 1


if __name__ == "__main__":
    sys.exit(main())
