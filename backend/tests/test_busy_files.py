"""Agent and skill files can be moved while something else is reading them (Windows locks them)."""

import threading
import time
from pathlib import Path

import pytest
from tests.lib_helpers import call

from studiolo.agents import specs
from studiolo.kernel import Kernel

SKILL = {"name": "Short notes", "description": "Keep notes short", "body": "Be brief."}


def hold_open(path: Path, seconds: float) -> threading.Thread:
    """Read `path` in another thread for a while, as a list refresh or a virus scanner does."""
    opened = threading.Event()

    def read() -> None:
        with path.open("rb"):
            opened.set()
            time.sleep(seconds)

    reader = threading.Thread(target=read)
    reader.start()
    assert opened.wait(5)
    return reader


def test_an_agent_is_deleted_and_restored_while_its_file_is_being_read(kernel: Kernel) -> None:
    agent = call(kernel, "agents.duplicate", {"id": "librarian"})
    for folder, action in ((specs.yours_dir, "agents.delete"), (specs.trash_dir, "agents.restore")):
        reader = hold_open(folder(kernel.home) / f"{agent.id}.yaml", 0.4)
        call(kernel, action, {"id": agent.id})
        reader.join()
    assert agent.id in {a.id for a in call(kernel, "agents.list").agents}


def test_a_skill_is_deleted_while_its_file_is_being_read(kernel: Kernel) -> None:
    skill = call(kernel, "skills.save", SKILL)
    reader = hold_open(kernel.home.vault_dir / ".studiolo/skills" / skill.id / "SKILL.md", 0.4)
    call(kernel, "skills.delete", {"id": skill.id})
    reader.join()
    assert skill.id in {s.id for s in call(kernel, "skills.list").trashed}


def test_an_agent_moved_away_during_the_listing_is_not_shown_as_broken(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent = call(kernel, "agents.duplicate", {"id": "librarian"})
    path = specs.yours_dir(kernel.home) / f"{agent.id}.yaml"
    original = Path.read_text

    def vanish(self: Path, encoding: str | None = None) -> str:
        if self == path:
            path.unlink()
        return original(self, encoding=encoding)

    monkeypatch.setattr(Path, "read_text", vanish)
    assert agent.id not in {a.id for a in call(kernel, "agents.list").agents}
