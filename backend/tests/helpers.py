"""Test-only actions registered next to the kernel's own, to exercise the invoke path."""

import shutil
import time
from pathlib import Path

from pydantic import BaseModel

from studiolo.contracts.notes import NoteRecord
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.migrate import MIGRATIONS_DIR

UI_AGENT = frozenset({Surface.UI, Surface.AGENT, Surface.CLI})
# Counts how often the idempotent handler really ran.
RUNS: list[str] = []
HOLD_SECONDS = 0.1


def scripts_up_to(tmp_path: Path, last: str) -> Path:
    """The migrations an older release shipped: every revision up to and including `last`."""
    scripts = tmp_path / f"migrations-{last}"
    shutil.copytree(MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    for script in (scripts / "versions").glob("*.py"):
        if script.name[:4] > last:
            script.unlink()
    return scripts


class NoteIn(BaseModel):
    """Input of `test.write_note`."""

    path: str
    title: str
    body: str = ""
    expected_hash: str | None = None


class CountOut(BaseModel):
    """Output of `test.count` and `test.agent_only`."""

    count: int


class Empty(BaseModel):
    """No input."""


class BudgetQuestionIn(BaseModel):
    """Input of `test.chat.budget_question`."""

    thread_id: str
    pending_text: str


def register_test_actions(registry: ActionRegistry) -> None:
    """Add test.write_note (write), test.count (idempotent write) and test.agent_only."""

    @registry.action(
        name="test.write_note", input=NoteIn, output=NoteRecord,
        permission=Permission.WRITE, surfaces=UI_AGENT, idempotent=True,
    )  # fmt: skip
    def write_note(ctx: ActionContext, data: NoteIn) -> NoteRecord:
        """Write a note through the vault write service."""
        rec = ctx.kernel.vault.write_note(
            ctx.uow,
            path=data.path,
            title=data.title,
            body=data.body,
            expected_hash=data.expected_hash,
        )
        time.sleep(HOLD_SECONDS)  # hold the write lock so racing callers really overlap
        return rec

    @registry.action(
        name="test.count", input=Empty, output=CountOut,
        permission=Permission.WRITE, surfaces=UI_AGENT, idempotent=True,
    )  # fmt: skip
    def count(ctx: ActionContext, _: Empty) -> CountOut:
        """Record a run and return how many ran so far."""
        RUNS.append("x")
        time.sleep(HOLD_SECONDS)
        ctx.emit("test.counted", {"n": len(RUNS)})
        return CountOut(count=len(RUNS))

    @registry.action(
        name="test.dangerous", input=Empty, output=CountOut,
        permission=Permission.DANGEROUS, surfaces=frozenset({Surface.AGENT}),
    )  # fmt: skip
    def dangerous(_: ActionContext, __: Empty) -> CountOut:
        """A dangerous action an agent may be granted (held back once untrusted content is in)."""
        return CountOut(count=1)

    @registry.action(
        name="test.chat.budget_question", input=BudgetQuestionIn, output=Empty,
        permission=Permission.WRITE, surfaces=UI_AGENT,
    )  # fmt: skip
    def chat_budget_question(ctx: ActionContext, data: BudgetQuestionIn) -> Empty:
        """Put a budget question in a chat, so the browser test can watch a queue pause at it."""
        from uuid import UUID

        from studiolo.modules.chat import questions, store

        thread_id = UUID(data.thread_id)
        store.get_thread(ctx.session, thread_id, live_only=True)
        questions.add_budget(ctx.session, thread_id, data.pending_text)
        ctx.emit("chat.thread_changed", {"thread_id": str(thread_id)})
        return Empty()

    @registry.action(
        name="test.agent_only", input=Empty, output=CountOut,
        permission=Permission.READ, surfaces=frozenset({Surface.AGENT}),
    )  # fmt: skip
    def agent_only(_: ActionContext, __: Empty) -> CountOut:
        """Reachable by agents only; never mounted on HTTP."""
        return CountOut(count=0)
