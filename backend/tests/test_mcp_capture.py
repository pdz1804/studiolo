"""Capture from outside agents: bad addresses never ask the owner, and a request can be followed."""

import json
from typing import Any
from uuid import UUID

import pytest
from tests.lib_helpers import call
from tests.test_mcp import decide, run_with_client
from typer.testing import CliRunner

from studiolo.cli.main import app
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke

URL = "https://example.com/article"
BAD_URLS = ["file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "not a url"]
MCP = CallerContext(surface=Surface.MCP, actor="mcp")
CLI_AGENT = CallerContext(surface=Surface.MCP, actor="cli-agent")


def _approvals(kernel: Kernel) -> int:
    return call(kernel, "approvals.list").total


def _request(kernel: Kernel, caller: CallerContext = MCP, url: str = URL) -> str:
    held = invoke(kernel, "capture.submit", {"url": url}, caller).approval
    assert held is not None
    return str(held.approval_id)


def _lookup(kernel: Kernel, approval_id: str, caller: CallerContext = MCP) -> Any:
    return invoke(kernel, "capture.get", {"approval_id": approval_id}, caller).output


def _refusal(kernel: Kernel, approval_id: str, caller: CallerContext = MCP) -> AppError:
    with pytest.raises(AppError) as err:
        _lookup(kernel, approval_id, caller)
    return err.value


@pytest.mark.parametrize("url", BAD_URLS)
def test_mcp_refuses_a_non_web_address_without_asking_the_owner(kernel: Kernel, url: str) -> None:
    async def scenario(client: Any) -> Any:
        return await client.call_tool("capture.submit", {"url": url})

    result = run_with_client(kernel, scenario)
    assert result.is_error
    assert result.content[0].text.startswith("capture_rejected:")
    assert _approvals(kernel) == 0


def test_agent_cli_refuses_a_non_web_address_without_asking_the_owner(kernel: Kernel) -> None:
    args = ["agent", "call", "capture.submit", "--input", json.dumps({"url": BAD_URLS[0]})]
    result = CliRunner().invoke(app, args)
    assert result.exit_code == 1
    assert "capture_rejected" in result.output
    assert _approvals(kernel) == 0


def test_an_agent_follows_its_capture_from_the_approval_id(kernel: Kernel) -> None:
    async def submit(client: Any) -> Any:
        return await client.call_tool("capture.submit", {"url": URL})

    approval_id = run_with_client(kernel, submit).structured_content["approval_id"]
    decided = decide(kernel, approval_id, "approve")

    async def follow(client: Any) -> Any:
        return await client.call_tool("capture.get", {"approval_id": approval_id})

    found = run_with_client(kernel, follow)
    assert found.is_error is False
    assert found.structured_content["snapshot_id"] == decided["result"]["snapshot_id"]
    assert found.structured_content["url"] == URL
    assert found.structured_content["status"] == "queued"
    by_snapshot = invoke(
        kernel, "capture.get", {"snapshot_id": decided["result"]["snapshot_id"]}, MCP
    ).output
    assert by_snapshot is not None
    assert by_snapshot.model_dump(mode="json") == found.structured_content


def test_a_request_not_yet_approved_or_rejected_says_so(kernel: Kernel) -> None:
    approval_id = _request(kernel)
    waiting = _refusal(kernel, approval_id)
    assert waiting.code is ErrorCode.CONFLICT and "waiting" in waiting.message
    call(
        kernel,
        "approvals.decide",
        {"approval_id": approval_id, "decision": "deny", "reason": "private note"},
    )
    rejected = _refusal(kernel, approval_id)
    assert rejected.code is ErrorCode.CONFLICT and "rejected" in rejected.message
    assert "private note" not in rejected.message


@pytest.mark.parametrize("approve", [False, True])
def test_another_clients_request_looks_like_an_unknown_id(kernel: Kernel, approve: bool) -> None:
    mine = _request(kernel)
    theirs = _request(kernel, CLI_AGENT, f"{URL}?other")
    if approve:
        decide(kernel, mine, "approve")
        decide(kernel, theirs, "approve")
    unknown = _refusal(kernel, str(UUID(int=1)))
    assert unknown.code is ErrorCode.NOT_FOUND
    for approval_id, caller in ((theirs, MCP), (mine, CLI_AGENT)):
        hidden = _refusal(kernel, approval_id, caller)
        assert (hidden.code, hidden.message) == (unknown.code, unknown.message)


def test_the_approval_of_another_action_looks_like_an_unknown_id(kernel: Kernel) -> None:
    held = invoke(kernel, "library.notes.create", {"title": "a", "body": "b"}, MCP).approval
    assert held is not None
    hidden = _refusal(kernel, str(held.approval_id))
    unknown = _refusal(kernel, str(UUID(int=1)))
    assert (hidden.code, hidden.message) == (unknown.code, unknown.message)


def test_the_owner_can_follow_any_capture_request(kernel: Kernel) -> None:
    approval_id = _request(kernel)
    decide(kernel, approval_id, "approve")
    assert call(kernel, "capture.get", {"approval_id": approval_id}).url == URL


@pytest.mark.parametrize(
    "payload", [{}, {"snapshot_id": str(UUID(int=1)), "approval_id": str(UUID(int=1))}]
)
def test_capture_get_takes_exactly_one_id(kernel: Kernel, payload: dict[str, str]) -> None:
    with pytest.raises(AppError) as err:
        invoke(kernel, "capture.get", payload, MCP)
    assert err.value.code is ErrorCode.INVALID_INPUT
