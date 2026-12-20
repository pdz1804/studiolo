"""Build the tool index, or check that the assistant finds the right tools.

    uv run python evals/tool_check.py index    rebuild system/tool_index.json after a guide changed
    uv run python evals/tool_check.py check    fail unless everything below holds

`index` also runs the questions and saves the score, date, question count and per-tool counts in
system/tool_check.json. `check` wants: a guide for every tool and skill, an index built from those
exact guides, at least five test questions each, the right tool loaded for at least 95% of the
questions, and a saved score at or above 95% that counted the same number of questions. It runs the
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

from studiolo import __version__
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
from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.permissions import Surface
from studiolo.contracts.settings import (
    MissedQuestion,
    ToolCheckResult,
    ToolCheckScore,
)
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


def scored_questions(path: Path) -> list[dict[str, Any]]:
    """Read the questions the finder is scored on; questions with no right tool are left out."""
    return [q for q in json.loads(path.read_text(encoding="utf-8")) if q["want"] != "none"]


def score(questions: list[dict[str, Any]], local: LocalEmbedder) -> ToolCheckScore:
    """Run the finder on every question and return the score, misses and per-tool counts."""
    index = tool_index.load_index()
    granted = [a.name for a in default_registry().for_surface(Surface.AGENT)]
    texts = {s.id: s.manifest.description for s in system_skills() if s.manifest}
    counts = Counter(str(q["want"]) for q in questions)
    right: Counter[str] = Counter()
    missed: list[MissedQuestion] = []
    for item in questions:
        picks = pick(local, index, [item["q"]], granted, texts)
        loaded = set(picks.tools) | {SKILL_PREFIX + s for s in picks.skills}
        want = str(item["want"])
        if loaded & {want, *item.get("also", [])}:
            right[want] += 1
        else:
            missed.append(MissedQuestion(question=str(item["q"]), want=want))
    total = len(questions)
    passed = total - len(missed)
    return ToolCheckScore(
        score=passed / total if total else 0.0,
        questions=total,
        passed=passed,
        checked_at=utc_now_iso(),
        version=__version__,
        missed=missed,
        tools={
            tool_id: ToolCheckResult(passed=right[tool_id], asked=asked)
            for tool_id, asked in sorted(counts.items())
        },
    )


def write_score(result: ToolCheckScore, path: Path | None = None) -> Path:
    """Save the check result next to the index, one field per line so a diff shows what moved."""
    target = path or tool_index.SCORE_PATH
    document = json.dumps(result.model_dump(mode="json"), indent=1, ensure_ascii=False)
    target.write_text(document + "\n", encoding="utf-8", newline="\n")
    return target


def saved_score_problems(saved: ToolCheckScore | None, question_count: int) -> list[str]:
    """Say why the saved score does not go with the questions this check asks."""
    if saved is None:
        return ["no saved tool check score: run `pnpm tools:index`"]
    problems: list[str] = []
    if saved.questions != question_count:
        problems.append(
            f"the saved check counted {saved.questions} questions, this check asks "
            f"{question_count}: run `pnpm tools:index`"
        )
    if saved.score < PASS:
        problems.append(
            f"the saved check scored {saved.score:.1%}, needs {PASS:.0%}: run `pnpm tools:index`"
        )
    return problems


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
        tool_index.load_index.cache_clear()
        result = score(scored_questions(path), local)
        write_score(result)
        print(f"wrote {tool_index.INDEX_PATH.name}: {len(guides) - 1} tools and skills")
        print(
            f"saved {tool_index.SCORE_PATH.name}: "
            f"{result.passed} of {result.questions} questions ({result.score:.1%})"
        )
        return 0
    problems = guide_problems(default_registry(), guides)
    stale = tool_index.stale_entries(tool_index.load_index(), guides, local.model_id)
    problems += [f"{i}: the index is out of date, run `pnpm tools:index`" for i in stale]
    questions = scored_questions(path)
    problems += question_problems(questions, guides)
    if problems:
        print("\n".join(f"  {p}" for p in problems))
        return 1
    result = score(questions, local)
    saved_problems = saved_score_problems(tool_index.load_score(), len(questions))
    print(
        f"right tool loaded: {result.score:.1%} of {result.questions} questions (needs {PASS:.0%})"
    )
    print("\n".join(f"  missed {m.want}: {m.question}" for m in result.missed))
    if saved_problems:
        print("\n".join(f"  {p}" for p in saved_problems))
    return 0 if result.score >= PASS and not saved_problems else 1


if __name__ == "__main__":
    sys.exit(main())
