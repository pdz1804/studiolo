import os
import shutil
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
LEFTHOOK = ROOT / "lefthook.yml"
FAKE_TOKEN = "ghp_" + "1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P7q8R"

# Mirrors gitleaks: a git error in the log range exits 0 instead of failing.
FAKE_GITLEAKS = """#!/bin/sh
opts=""
for arg in "$@"; do
  case "$arg" in
    --log-opts=*) opts="${arg#--log-opts=}" ;;
  esac
done
if ! commits=$(git log --format=%H $opts 2>/dev/null); then
  echo "failed to scan Git repository" >&2
  exit 0
fi
for commit in $commits; do
  if git show --format= "$commit" | grep -qE 'ghp_[0-9A-Za-z]{36}'; then
    echo "leaks found" >&2
    exit 1
  fi
done
exit 0
"""


def _shell() -> str:
    git = Path(shutil.which("git") or "git").resolve()
    candidates = [
        git.parent.parent / "bin" / "sh.exe",
        git.parent.parent / "usr" / "bin" / "sh.exe",
        git.parent.parent.parent / "bin" / "sh.exe",
    ]
    if os.name != "nt":
        for name in ("sh", "bash"):
            found = shutil.which(name)
            if found:
                return found
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    for name in ("sh", "bash"):
        found = shutil.which(name)
        if found:
            return found
    raise AssertionError("no POSIX shell found")


def _hook_script() -> str:
    hooks = yaml.safe_load(LEFTHOOK.read_text(encoding="utf-8"))
    job = next(job for job in hooks["pre-push"]["jobs"] if job["name"] == "gitleaks")
    return str(job["run"])


def _git(repo: Path, *args: str) -> None:
    done = subprocess.run(
        ["git", *args],
        cwd=repo,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    assert done.returncode == 0, done.stdout + done.stderr


def _repo(tmp_path: Path) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "test@example.com")
    _git(repo, "config", "user.name", "Test")
    _git(repo, "config", "core.autocrlf", "false")
    (repo / "readme.txt").write_text("clean\n", encoding="utf-8")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "init")
    return repo


def _run_hook(repo: Path, tmp_path: Path) -> subprocess.CompletedProcess[str]:
    bindir = tmp_path / "bin"
    bindir.mkdir(exist_ok=True)
    stub = bindir / "gitleaks"
    stub.write_text(FAKE_GITLEAKS, encoding="utf-8", newline="\n")
    stub.chmod(0o755)
    script = tmp_path / "hook.sh"
    script.write_text(_hook_script(), encoding="utf-8", newline="\n")
    env = {**os.environ, "PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}"}
    return subprocess.run(
        [_shell(), script.as_posix()],
        cwd=repo,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
        check=False,
    )


def test_pre_push_scan_fails_without_origin_main(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    (repo / "secret.txt").write_text(FAKE_TOKEN, encoding="utf-8")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "add token")

    done = _run_hook(repo, tmp_path)

    assert done.returncode != 0, done.stdout + done.stderr


def test_pre_push_scan_covers_a_branch_not_checked_out(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    _git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
    _git(repo, "checkout", "-q", "-b", "feature")
    (repo / "secret.txt").write_text(FAKE_TOKEN, encoding="utf-8")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "add token")
    _git(repo, "checkout", "-q", "main")

    done = _run_hook(repo, tmp_path)

    assert done.returncode != 0, done.stdout + done.stderr


def test_pre_push_scan_passes_when_there_is_no_secret(tmp_path: Path) -> None:
    repo = _repo(tmp_path)

    done = _run_hook(repo, tmp_path)

    assert done.returncode == 0, done.stdout + done.stderr
