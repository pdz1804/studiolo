"""The CLI for outside coding agents: MCP tools, JSON in and out, writes held for approval."""

import json
from typing import Any

from typer.testing import CliRunner

from studiolo.api.app import default_registry
from studiolo.cli.main import app
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.storage.paths import StudioloHome

runner = CliRunner()


def run(*args: str) -> Any:
    result = runner.invoke(app, list(args))
    assert result.exit_code == 0, result.output
    return result


def test_agent_tools_lists_the_mcp_surface_and_help_says_writes_wait() -> None:
    tools = json.loads(run("agent", "tools").output)
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    exposed = {spec.name for spec in kernel.registry.for_surface(Surface.MCP)}
    kernel.close()
    assert {tool["name"] for tool in tools} == exposed
    assert "library.notes.create" in exposed
    assert "approvals.decide" not in exposed
    create = next(tool for tool in tools if tool["name"] == "library.notes.create")
    assert create["input_schema"] is not None
    help_text = runner.invoke(app, ["agent", "--help"]).output
    assert "writes wait for the owner's approval" in help_text


def test_agent_call_write_returns_an_approval_id_and_changes_nothing() -> None:
    created = json.loads(
        run(
            "agent",
            "call",
            "library.notes.create",
            "--input",
            json.dumps({"title": "Phở bò ngoài", "body": "Chờ duyệt."}),
        ).output
    )
    assert created["status"] == "approval_required"
    assert created["action"] == "library.notes.create"
    assert created["approval_id"]

    pending = json.loads(run("approvals", "list", "--json").output)["approvals"]
    assert [(a["id"], a["actor"], a["surface"]) for a in pending] == [
        (created["approval_id"], "cli-agent", "mcp")
    ]
    assert json.loads(run("note", "list", "--json").output)["total"] == 0
    home = StudioloHome.resolve()
    assert list(home.vault_dir.rglob("*.md")) == []


def test_agent_call_read_returns_data() -> None:
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    invoke(
        kernel,
        "library.notes.create",
        {"title": "Cà phê sữa đá", "body": "Nước dừng ninh xương"},
        CallerContext(surface=Surface.CLI, actor="cli"),
    )
    kernel.close()
    found = json.loads(
        run("agent", "call", "search.query", "--input", json.dumps({"q": "ca phe"})).output
    )
    assert found["hits"][0]["title"] == "Cà phê sữa đá"
    listing = json.loads(run("agent", "call", "library.notes.list").output)
    assert [note["title"] for note in listing["notes"]] == ["Cà phê sữa đá"]


def test_agent_call_refuses_an_action_not_on_the_mcp_surface() -> None:
    result = runner.invoke(app, ["agent", "call", "approvals.list", "--input", "{}"])
    assert result.exit_code == 1
    assert "not exposed on the mcp surface" in result.output
    result = runner.invoke(app, ["agent", "call", "vault.reindex"])
    assert result.exit_code == 1
    assert "not exposed on the mcp surface" in result.output


def test_agent_call_rejects_input_that_is_not_a_json_object() -> None:
    bad = runner.invoke(app, ["agent", "call", "search.query", "--input", "not json"])
    assert bad.exit_code == 2
    assert "input is not valid JSON" in bad.output
    wrong = runner.invoke(app, ["agent", "call", "search.query", "--input", "[]"])
    assert wrong.exit_code == 2
    assert "input must be a JSON object" in wrong.output


def test_agent_call_draft_lands_one_pending_draft_in_the_inbox() -> None:
    drafted = json.loads(
        run(
            "agent",
            "call",
            "library.draft",
            "--input",
            json.dumps(
                {
                    "title": "Lesson from a coding session",
                    "body": "What was learned and why it matters.",
                    "tags": ["lesson"],
                }
            ),
        ).output
    )
    assert drafted["review_id"]
    inbox = json.loads(run("action", "library.review.list", "{}").output)
    assert inbox["total"] == 1
    item = inbox["items"][0]
    assert item["id"] == drafted["review_id"]
    assert item["status"] == "pending"
    assert item["title"] == "Lesson from a coding session"
    assert item["author"] == "cli-agent"
    assert item["writer"] == "outside_agent"
    assert item["tainted"] is True
    assert list(StudioloHome.resolve().vault_dir.rglob("*.md")) == []
