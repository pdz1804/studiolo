"""The eval scripts print Vietnamese test questions, whatever encoding the console gives them."""

import ast
import os
import subprocess
import sys
from pathlib import Path

import pytest

EVALS = Path(__file__).resolve().parents[1] / "evals"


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
