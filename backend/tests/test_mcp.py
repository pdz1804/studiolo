"""The MCP server: tools from the registry, gated writes, resources and the HTTP guards."""

from collections.abc import Awaitable, Callable
from typing import Any

import anyio
import httpx
import pytest
from mcp import Client
from mcp.server.lowlevel import Server
from tests.lib_helpers import call, dump

from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.mcp import build_http_app, build_server

NOTE_ARGS = {"title": "Phở bò", "body": "Nước dùng ninh xương trong tám tiếng."}


def run_with_client(kernel: Kernel, scenario: Callable[[Client], Awaitable[Any]]) -> Any:
    async def main() -> Any:
        async with Client(build_server(kernel)) as client:
            return await scenario(client)

    return anyio.run(main)


def decide(kernel: Kernel, approval_id: str, decision: str) -> dict[str, Any]:
    out = call(kernel, "approvals.decide", {"approval_id": approval_id, "decision": decision})
    return dump(out)


def test_tools_are_generated_from_the_mcp_surface_only(kernel: Kernel) -> None:
    async def scenario(client: Client) -> list[Any]:
        return (await client.list_tools()).tools

    tools = {t.name: t for t in run_with_client(kernel, scenario)}
    exposed = {s.name for s in kernel.registry.for_surface(Surface.MCP)}
    assert set(tools) == exposed
    assert {
        "search.query",
        "library.notes.create",
        "library.notes.get",
        "capture.submit",
    } <= exposed
    # Approvals, reindex and note edits are human-only.
    assert not {"approvals.decide", "approvals.list", "vault.reindex"} & exposed
    spec = kernel.registry.get("library.notes.create")
    assert tools["library.notes.create"].input_schema == spec.input_model.model_json_schema()
    assert tools["search.query"].annotations is not None
    assert tools["search.query"].annotations.read_only_hint is True
    assert tools["search.query"].output_schema is not None


def test_search_returns_data_and_a_write_waits_for_approval(kernel: Kernel) -> None:
    call(kernel, "library.notes.create", {"title": "Cà phê sữa đá", "body": "Vị đắm đà"})

    async def scenario(client: Client) -> tuple[Any, Any]:
        hit = await client.call_tool("search.query", {"q": "ca phe"})
        held = await client.call_tool("library.notes.create", NOTE_ARGS)
        return hit, held

    hit, held = run_with_client(kernel, scenario)
    assert hit.is_error is False
    assert hit.structured_content["hits"][0]["title"] == "Cà phê sữa đá"
    assert held.is_error is False
    assert "approval id" in held.content[0].text.lower()
    assert held.structured_content["status"] == "approval_required"
    # Nothing was written: the vault and the index only hold the first note.
    assert call(kernel, "library.notes.list").total == 1
    assert len(list(kernel.home.vault_dir.rglob("*.md"))) == 1

    approval_id = held.structured_content["approval_id"]
    pending = dump(call(kernel, "approvals.list", {"status": "pending"}))["approvals"]
    assert [(a["id"], a["actor"], a["surface"], a["tainted"]) for a in pending] == [
        (approval_id, "mcp", "mcp", True)
    ]
    decided = decide(kernel, approval_id, "approve")
    assert decided["status"] == "approved"
    notes = call(kernel, "library.notes.list").notes
    assert {n.title for n in notes} == {"Cà phê sữa đá", "Phở bò"}
    assert len(list(kernel.home.vault_dir.rglob("*.md"))) == 2


def test_a_rejected_write_never_reaches_the_vault(kernel: Kernel) -> None:
    async def scenario(client: Client) -> Any:
        return await client.call_tool("library.notes.create", NOTE_ARGS)

    held = run_with_client(kernel, scenario)
    assert decide(kernel, held.structured_content["approval_id"], "deny")["status"] == "denied"
    assert call(kernel, "library.notes.list").total == 0
    assert list(kernel.home.vault_dir.rglob("*.md")) == []


def test_tainted_writes_wait_even_when_the_surface_is_trusted(kernel: Kernel) -> None:
    """The gate is the kernel's: a tainted caller never executes, whatever transport it used."""
    caller = CallerContext(surface=Surface.MCP, actor="mcp", tainted=True)
    result = invoke(kernel, "library.notes.create", NOTE_ARGS, caller)
    assert result.approval is not None
    assert result.output is None
    assert call(kernel, "library.notes.list").total == 0


def test_errors_come_back_as_tool_errors(kernel: Kernel) -> None:
    async def scenario(client: Client) -> tuple[Any, Any, Any]:
        unknown = await client.call_tool("vault.reindex", {})
        bad = await client.call_tool("search.query", {"q": ""})
        missing = await client.call_tool(
            "library.notes.get", {"id": "00000000-0000-0000-0000-000000000000"}
        )
        return unknown, bad, missing

    unknown, bad, missing = run_with_client(kernel, scenario)
    assert unknown.is_error and "unknown tool" in unknown.content[0].text
    assert bad.is_error
    assert missing.is_error and "not_found" in missing.content[0].text


def test_notes_are_readable_resources(kernel: Kernel) -> None:
    note = call(kernel, "library.notes.create", {"title": "Bún chả", "body": "Than hoa."})

    async def scenario(client: Client) -> tuple[Any, Any, Any]:
        listed = await client.list_resources()
        templates = await client.list_resource_templates()
        read = await client.read_resource(f"studiolo://note/{note.id}")
        return listed, templates, read

    listed, templates, read = run_with_client(kernel, scenario)
    assert [r.uri for r in listed.resources] == [f"studiolo://note/{note.id}"]
    assert templates.resource_templates[0].uri_template == "studiolo://note/{id}"
    assert "Than hoa." in read.contents[0].text


def test_board_cards_are_gated_and_movable_once_board_actions_exist(kernel: Kernel) -> None:
    names = {s.name for s in kernel.registry.for_surface(Surface.MCP)}
    create = next((n for n in sorted(names) if "board" in n and "create" in n), None)
    move = next((n for n in sorted(names) if "board" in n and "move" in n), None)
    if create is None or move is None:
        pytest.skip("board actions are not registered on the mcp surface yet")

    async def scenario(client: Client) -> Any:
        return await client.call_tool(create, {"title": "Ôn thi"})

    held = run_with_client(kernel, scenario)
    assert held.structured_content["status"] == "approval_required"
    result = decide(kernel, held.structured_content["approval_id"], "approve")["result"]
    assert result is not None
    schema = kernel.registry.get(move).input_model.model_json_schema()
    payload: dict[str, Any] = {"id": result["id"]}
    for field in schema.get("required", []):
        if field != "id":
            spec = schema["properties"][field]
            payload[field] = (spec.get("enum") or ["todo"])[0]

    async def move_card(client: Client) -> Any:
        return await client.call_tool(move, payload)

    moved = run_with_client(kernel, move_card)
    assert moved.structured_content["status"] == "approval_required"
    assert (
        decide(kernel, moved.structured_content["approval_id"], "approve")["status"] == "approved"
    )


# --- Streamable HTTP guards ------------------------------------------------------------------
PORT = 8765
TOKEN = "launch-token"
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}
MCP_HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


def post(kernel: Kernel, headers: dict[str, str]) -> int:
    server: Server[Any] = build_server(kernel)
    app = build_http_app(server, TOKEN, PORT)

    async def main() -> int:
        # The session manager only checks Host and Origin once its task group is running.
        async with server.session_manager.run():
            transport = httpx.ASGITransport(app=app)
            base = f"http://127.0.0.1:{PORT}"
            async with httpx.AsyncClient(transport=transport, base_url=base) as c:
                response = await c.post("/mcp", json=INITIALIZE, headers={**MCP_HEADERS, **headers})
                return response.status_code

    return anyio.run(main)


def test_http_rejects_a_missing_or_wrong_token(kernel: Kernel) -> None:
    assert post(kernel, {}) == 401
    assert post(kernel, {"Authorization": "Bearer nope"}) == 401


def test_http_rejects_a_foreign_origin_or_host_even_with_the_token(kernel: Kernel) -> None:
    bearer = {"Authorization": f"Bearer {TOKEN}"}
    assert post(kernel, {**bearer, "Origin": "https://evil.example"}) == 403
    assert post(kernel, {**bearer, "Host": "evil.example"}) == 421


def test_http_accepts_the_token_from_a_local_origin(kernel: Kernel) -> None:
    headers = {"Authorization": f"Bearer {TOKEN}", "Origin": f"http://localhost:{PORT}"}
    assert post(kernel, headers) == 200
