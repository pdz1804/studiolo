"""Test-only helper for the Board browser tests: an agent proposes moving a task.

The browser can only reach the ui surface, so the end-to-end test runs this in a second process on
the same throwaway data dir. It opens a kernel, invokes `board.tasks.move` as an agent (held by the
approval gate, nothing moves) and prints the approval id. The running server notices the new
events through its database poll.

Run: `uv run python -m tests.e2e_board_agent --title "Pin the model" --column doing`.
The data dir must be a throwaway under the OS temp dir; anything else is refused.
"""

import argparse
import sys

from tests.e2e_server import require_temp_home

from studiolo.api.app import default_registry
from studiolo.contracts.board import TasksListOutput
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.storage.paths import StudioloHome


def propose_move(kernel: Kernel, title: str, column: str, actor: str) -> str:
    """Ask, as an agent, to move the task titled `title`; return the pending approval id."""
    caller = CallerContext(surface=Surface.AGENT, actor=actor)
    found = invoke(kernel, "board.tasks.list", {"q": title}, caller).output
    assert isinstance(found, TasksListOutput)
    matches = [t for t in found.tasks if t.title == title]
    if len(matches) != 1:
        raise SystemExit(f"expected exactly one task titled {title!r}, found {len(matches)}")
    held = invoke(
        kernel, "board.tasks.move", {"id": str(matches[0].id), "column": column}, caller
    ).approval
    if held is None:
        raise SystemExit("the move was not held by the approval gate")
    return str(held.approval_id)


def main(argv: list[str] | None = None) -> None:
    """Parse arguments, propose the move and print the approval id."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--title", required=True)
    parser.add_argument("--column", required=True)
    parser.add_argument("--actor", default="agent:board-keeper")
    args = parser.parse_args(argv)
    require_temp_home()
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    try:
        print(propose_move(kernel, args.title, args.column, args.actor))
    finally:
        kernel.close()


if __name__ == "__main__":
    main(sys.argv[1:])
