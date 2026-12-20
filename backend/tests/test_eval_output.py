"""The eval scripts print Vietnamese test questions and save the tool check score."""

import ast
import functools
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from tests.lib_helpers import call, dump

from studiolo.agents import tool_index
from studiolo.agents.tool_guides import load_guides
from studiolo.agents.tool_picker import Picks
from studiolo.contracts.permissions import Surface
from studiolo.contracts.settings import ToolCheckResult, ToolCheckScore
from studiolo.kernel import Kernel

EVALS = Path(__file__).resolve().parents[1] / "evals"


def load_script(name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name.removesuffix(".py"), EVALS / name)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("script", ["tool_check.py", "answer_check.py"])
def test_an_eval_script_prints_vietnamese_to_a_cp1252_pipe(script: str) -> None:
    # Windows gives piped output its ANSI code page (cp1252), which has no Vietnamese letters.
    code = (
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('m', {str(EVALS / script)!r})\n"
        "mod = importlib.util.module_from_spec(spec)\n"
        "spec.loader.exec_module(mod)\n"
        "mod.utf8_output()\n"
        "print('Tạo ghi chú về Dầu Tiếng')\n"
    )
    env = {**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, env=env, timeout=120, check=False
    )
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    assert done.stdout.decode("utf-8").strip() == "Tạo ghi chú về Dầu Tiếng"


@pytest.mark.parametrize("script", ["tool_check.py", "answer_check.py"])
def test_main_switches_to_utf8_before_anything_else(script: str) -> None:
    # Running main() needs the downloaded model, so check that it calls the helper first.
    tree = ast.parse((EVALS / script).read_text(encoding="utf-8"))
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "main")
    body = main.body[1:] if ast.get_docstring(main) else main.body
    first = body[0]
    assert isinstance(first, ast.Expr) and isinstance(first.value, ast.Call)
    assert isinstance(first.value.func, ast.Name) and first.value.func.id == "utf8_output"


QUESTIONS = [
    {"q": "what do my notes say about Raft", "want": "search.query"},
    {"q": "plan three steps to learn Raft", "want": "board.tasks.create"},
    {"q": "ghi chú Raft đang gắn với việc nào", "want": "search.query"},
]


def test_index_saves_the_score_date_question_count_and_per_tool_counts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mod = load_script("tool_check.py")
    monkeypatch.setattr(tool_index, "SCORE_PATH", tmp_path / "tool_check.json")
    monkeypatch.setattr(tool_index, "load_index", lambda: None)
    monkeypatch.setattr(
        mod,
        "pick",
        lambda _local, _index, questions, _granted, _texts: (
            Picks(tools=frozenset({"search.query"}), skills=())
            if questions == ["what do my notes say about Raft"]
            else Picks(tools=frozenset(), skills=())
        ),
    )

    result = mod.score(QUESTIONS, object())
    mod.write_score(result)

    saved = json.loads((tmp_path / "tool_check.json").read_text(encoding="utf-8"))
    assert saved["questions"] == 3 and saved["passed"] == 1
    assert saved["score"] == pytest.approx(1 / 3)
    assert saved["checked_at"] and saved["version"]
    assert saved["tools"] == {
        "board.tasks.create": {"passed": 0, "asked": 1},
        "search.query": {"passed": 1, "asked": 2},
    }
    assert saved["missed"] == [
        {"question": "plan three steps to learn Raft", "want": "board.tasks.create"},
        {"question": "ghi chú Raft đang gắn với việc nào", "want": "search.query"},
    ]


def test_index_command_writes_the_index_and_the_score_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mod = load_script("tool_check.py")
    questions = tmp_path / "questions.json"
    questions.write_text(json.dumps(QUESTIONS), encoding="utf-8")
    monkeypatch.setattr(tool_index, "INDEX_PATH", tmp_path / "tool_index.json")
    monkeypatch.setattr(tool_index, "SCORE_PATH", tmp_path / "tool_check.json")
    load_index = functools.lru_cache(maxsize=1)(lambda: None)
    monkeypatch.setattr(tool_index, "load_index", load_index)
    monkeypatch.setattr(tool_index, "build", lambda _local, _guides: {"model": "m", "entries": {}})
    monkeypatch.setattr(mod, "embedder", lambda: object())
    monkeypatch.setattr(
        mod,
        "pick",
        lambda *_args: Picks(tools=frozenset({"search.query"}), skills=()),
    )
    monkeypatch.setattr(sys, "argv", ["tool_check.py", "index", str(questions)])

    assert mod.main() == 0

    assert (tmp_path / "tool_index.json").is_file()
    saved = json.loads((tmp_path / "tool_check.json").read_text(encoding="utf-8"))
    assert saved["questions"] == 3 and saved["passed"] == 2


def test_check_fails_when_the_saved_score_is_low_or_counts_other_questions() -> None:
    mod = load_script("tool_check.py")
    good = ToolCheckScore(
        score=0.97, questions=431, passed=418, checked_at="2026-12-20T00:00:00.000Z",
        version="0.4.0",
    )  # fmt: skip
    assert mod.saved_score_problems(good, 431) == []
    assert any("no saved" in p for p in mod.saved_score_problems(None, 431))
    low = good.model_copy(update={"score": 0.94})
    assert any("94.0%" in p for p in mod.saved_score_problems(low, 431))
    assert any("430" in p for p in mod.saved_score_problems(good, 430))


def test_load_score_reads_a_good_file_and_ignores_a_bad_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    score_path = tmp_path / "tool_check.json"
    monkeypatch.setattr(tool_index, "SCORE_PATH", score_path)
    assert tool_index.load_score() is None
    score_path.write_text("{not json", encoding="utf-8")
    assert tool_index.load_score() is None
    saved = ToolCheckScore(
        score=0.99, questions=3, passed=3, checked_at="2026-12-20T00:00:00.000Z",
        version="0.4.0",
    )  # fmt: skip
    score_path.write_text(saved.model_dump_json(), encoding="utf-8")
    assert tool_index.load_score() == saved


def test_agents_settings_lists_every_tool_with_the_saved_score(
    kernel: Kernel, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    score_path = tmp_path / "tool_check.json"
    monkeypatch.setattr(tool_index, "SCORE_PATH", score_path)
    saved = ToolCheckScore(
        score=0.98, questions=2, passed=2, checked_at="2026-12-20T00:00:00.000Z",
        version="0.4.0",
        tools={"search.query": ToolCheckResult(passed=2, asked=2)},
    )  # fmt: skip
    score_path.write_text(saved.model_dump_json(), encoding="utf-8")

    out = dump(call(kernel, "settings.agents.get"))
    tools = {tool["id"]: tool for tool in out["tools"]}
    guides = load_guides()
    assert out["score"]["questions"] == 2 and out["score"]["score"] == 0.98
    assert set(guides) <= set(tools)
    assert tools["search.query"]["description"] == guides["search.query"].what
    assert tools["search.query"]["permission"] == "read"
    assert tools["search.query"]["score"] == {"passed": 2, "asked": 2}
    assert tools["board.tasks.create"]["permission"] == "write"
    assert tools["skill:weekly-digest"]["permission"] is None
    assert tools["skill:weekly-digest"]["score"] is None


def test_agents_settings_without_a_saved_score_still_lists_tools(
    kernel: Kernel, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool_index, "SCORE_PATH", tmp_path / "missing.json")
    out = dump(call(kernel, "settings.agents.get"))
    assert out["score"] is None
    assert any(tool["id"] == "search.query" and tool["score"] is None for tool in out["tools"])
    names = [spec.name for spec in kernel.registry.for_surface(Surface.AGENT)]
    assert "settings.agents.get" not in names
