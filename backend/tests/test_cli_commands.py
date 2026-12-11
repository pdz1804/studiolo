"""CLI scripting commands (typer CliRunner) and the real `studiolo mcp` stdio process."""

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import anyio
from mcp import Client, StdioServerParameters
from typer.testing import CliRunner

from studiolo.api.app import default_registry
from studiolo.cli.main import app
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.storage.paths import HOME_ENV, StudioloHome

runner = CliRunner()


def run(*args: str) -> Any:
    result = runner.invoke(app, list(args))
    assert result.exit_code == 0, result.output
    return result


def test_note_add_list_and_search_with_json_output() -> None:
    added = json.loads(
        run("note", "add", "--title", "Phở bò", "--body", "Nước dùng ninh xương", "--json").output
    )
    assert added["title"] == "Phở bò"
    listed = json.loads(run("note", "list", "--json").output)
    assert [n["id"] for n in listed["notes"]] == [added["id"]]
    found = json.loads(run("note", "search", "pho", "--json").output)
    assert found["hits"][0]["note_id"] == added["id"]
    assert "Phở bò" in run("note", "list").output
    assert "1 hits" in run("note", "search", "pho").output


def test_note_add_into_a_collection_by_name_and_unknown_collection_fails() -> None:
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    caller = CallerContext(surface=Surface.CLI, actor="cli")
    invoke(kernel, "library.collections.create", {"name": "Ẩm thực"}, caller)
    kernel.close()
    added = json.loads(
        run("note", "add", "--title", "Bún", "--collection", "ẩm thực", "--json").output
    )
    assert added["collection_id"] is not None
    assert json.loads(run("note", "list", "--collection", "Ẩm thực", "--json").output)["total"] == 1
    assert (
        runner.invoke(app, ["note", "add", "--title", "x", "--collection", "Nope"]).exit_code == 1
    )


def test_note_add_reads_stdin_and_rejects_a_blank_title() -> None:
    result = runner.invoke(
        app, ["note", "add", "--title", "Stdin", "--body", "-"], input="từ stdin"
    )
    assert result.exit_code == 0, result.output
    shown = json.loads(run("note", "list", "--json").output)["notes"][0]
    assert shown["title"] == "Stdin"
    assert runner.invoke(app, ["note", "add", "--title", ""]).exit_code == 1


def test_vietnamese_goes_through_pipes_as_utf8(isolated_home: Path) -> None:
    """Windows opens pipes in the old system code page; forcing one here shows it anywhere."""

    def piped(*args: str, stdin: str = "") -> str:
        done = subprocess.run(
            [sys.executable, "-c", "from studiolo.cli.main import app; app()", *args],
            input=stdin.encode(),
            capture_output=True,
            env={**os.environ, HOME_ENV: str(isolated_home), "PYTHONIOENCODING": "cp1252"},
            check=False,
        )
        assert done.returncode == 0, done.stderr.decode(errors="replace")
        return done.stdout.decode("utf-8")

    note = json.loads(
        piped("note", "add", "--title", "Phở bò", "--body", "-", "--json", stdin="Nước dùng")
    )
    assert (note["title"], note["body"].strip()) == ("Phở bò", "Nước dùng")
    assert json.loads(piped("note", "list", "--json"))["notes"][0]["title"] == "Phở bò"


def test_approvals_list_approve_and_reject_a_held_mcp_write() -> None:
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    caller = CallerContext(surface=Surface.MCP, actor="mcp", tainted=True)
    ids: list[str] = []
    for title in ("Giữ lại", "Từ chối"):
        held = invoke(kernel, "library.notes.create", {"title": title}, caller).approval
        assert held is not None
        ids.append(str(held.approval_id))
    kernel.close()

    pending = json.loads(run("approvals", "list", "--json").output)["approvals"]
    assert {a["id"] for a in pending} == set(ids)
    assert json.loads(run("approvals", "approve", ids[0], "--json").output)["status"] == "approved"
    assert "denied" in run("approvals", "reject", ids[1], "--reason", "no").output
    titles = [n["title"] for n in json.loads(run("note", "list", "--json").output)["notes"]]
    assert titles == ["Giữ lại"]
    assert runner.invoke(app, ["approvals", "approve", ids[0]]).exit_code == 1  # already decided
    assert "0 approvals" in run("approvals", "list").output


def test_mcp_over_stdio_serves_tools_from_a_real_process(isolated_home: Path) -> None:
    params = StdioServerParameters(
        command=sys.executable,
        args=["-c", "from studiolo.cli.main import app; app()", "mcp"],
        env={**os.environ, HOME_ENV: str(isolated_home)},
    )

    async def main() -> tuple[set[str], Any]:
        async with Client(params) as client:
            names = {t.name for t in (await client.list_tools()).tools}
            held = await client.call_tool("library.notes.create", {"title": "ống"})
            return names, held.structured_content

    names, structured = anyio.run(main)
    assert "search.query" in names
    assert structured["status"] == "approval_required"


def test_mcp_token_files_are_per_port_and_removed_only_when_ours(isolated_home: Path) -> None:
    from studiolo.cli.commands import _remove_if_ours, mcp_token_path

    home = StudioloHome(isolated_home)
    assert mcp_token_path(home, 8765) != mcp_token_path(home, 8766)
    assert mcp_token_path(home, 8765).name == "mcp-8765.token"
    path = mcp_token_path(home, 8765)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("someone-elses", encoding="utf-8")
    _remove_if_ours(path, "mine")
    assert path.exists()  # another launch replaced it: leave it alone
    path.write_text("mine", encoding="utf-8")
    _remove_if_ours(path, "mine")
    assert not path.exists()
    _remove_if_ours(path, "mine")  # already gone: no error
