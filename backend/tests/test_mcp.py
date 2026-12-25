"""The MCP server: tools from the registry, gated writes, resources and the HTTP guards."""

import socket
from collections.abc import Awaitable, Callable
from typing import Any
from uuid import UUID

import anyio
import httpx
import mcp_types as types
import pytest
from anyio.streams.memory import MemoryObjectReceiveStream, MemoryObjectSendStream
from mcp import Client
from mcp.server.context import CallNext, HandlerResult, ServerMiddleware, ServerRequestContext
from mcp.server.lowlevel import Server
from mcp.shared.message import SessionMessage
from tests.lib_helpers import call, dump

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, CallerContext, Kernel, invoke
from studiolo.kernel.transport_security import bearer_matches
from studiolo.mcp import build_http_app, build_server, run_http
from studiolo.mcp.server import PRE_REQUEST_REPLAY_LIMIT, _read_opening_request, _serve_stdio
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline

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
        (approval_id, "mcp", "mcp", False)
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


def test_an_untainted_mcp_write_is_still_held(kernel: Kernel) -> None:
    """The gate keys on the surface: an outside principal waits even without a taint stamp."""
    caller = CallerContext(surface=Surface.MCP, actor="mcp", tainted=False)
    result = invoke(kernel, "library.notes.create", NOTE_ARGS, caller)
    assert result.approval is not None
    assert result.output is None
    assert call(kernel, "library.notes.list").total == 0


def test_an_approved_mcp_note_keeps_its_author_and_is_untrusted(kernel: Kernel) -> None:
    held = run_with_client(kernel, lambda c: c.call_tool("library.notes.create", NOTE_ARGS))
    result = decide(kernel, held.structured_content["approval_id"], "approve")["result"]
    note = call(kernel, "library.notes.get", {"id": result["id"]})
    assert note.author == "mcp"
    assert note.tainted is True
    assert note.writer == "outside_agent"
    listed = call(kernel, "library.notes.list").notes
    assert (listed[0].tainted, listed[0].writer) == (True, "outside_agent")
    due = call(kernel, "library.recall.due").items
    assert (due[0].tainted, due[0].writer) == (True, "outside_agent")
    hits = call(kernel, "search.query", {"q": "Nuoc"}).hits
    assert (hits[0].tainted, hits[0].writer) == (True, "outside_agent")
    text = next(kernel.home.vault_dir.rglob("*.md")).read_text(encoding="utf-8")
    assert "author: mcp" in text
    assert "tainted: true" in text
    # A human-written note stays trusted and is still credited to the user.
    mine = call(kernel, "library.notes.create", {"title": "Của tôi"})
    assert (mine.author, mine.tainted, mine.writer) == ("user", False, "owner")


def test_outside_principals_cannot_open_trashed_notes(kernel: Kernel) -> None:
    note = call(kernel, "library.notes.create", {"title": "Bỏ đi", "body": "x"})
    call(kernel, "library.notes.delete", {"id": str(note.id)})
    assert call(kernel, "library.notes.get", {"id": str(note.id)}).deleted_at is not None

    async def scenario(client: Client) -> tuple[Any, Any]:
        tool = await client.call_tool("library.notes.get", {"id": str(note.id)})
        try:
            await client.read_resource(f"studiolo://note/{note.id}")
        except Exception as exc:  # the SDK surfaces handler errors as MCP errors
            return tool, exc
        return tool, None

    tool, resource_error = run_with_client(kernel, scenario)
    assert tool.is_error and "not_found" in tool.content[0].text
    assert resource_error is not None and "not_found" in str(resource_error)
    agent = CallerContext(surface=Surface.AGENT, actor="agent:x")
    with pytest.raises(AppError) as err:
        invoke(kernel, "library.notes.get", {"id": str(note.id)}, agent)
    assert err.value.code is ErrorCode.NOT_FOUND


def test_untrusted_content_is_flagged_for_the_client(kernel: Kernel) -> None:
    held = run_with_client(kernel, lambda c: c.call_tool("library.notes.create", NOTE_ARGS))
    result = decide(kernel, held.structured_content["approval_id"], "approve")["result"]

    async def scenario(client: Client) -> tuple[Any, Any]:
        tool = await client.call_tool("library.notes.get", {"id": result["id"]})
        read = await client.read_resource(f"studiolo://note/{result['id']}")
        return tool, read

    tool, read = run_with_client(kernel, scenario)
    assert "Untrusted content" in tool.content[0].text
    assert tool.structured_content["tainted"] is True
    assert "Untrusted content" in read.contents[0].text


def test_mcp_draft_ignores_a_foreign_snapshot_and_is_marked_untrusted(kernel: Kernel) -> None:
    async def scenario(client: Client) -> tuple[Any, Any]:
        forged = await client.call_tool(
            "library.draft",
            {"title": "t", "body": "b", "snapshot_id": "00000000-0000-0000-0000-000000000001"},
        )
        ok = await client.call_tool("library.draft", {"title": "Bản nháp", "body": "b"})
        return forged, ok

    forged, ok = run_with_client(kernel, scenario)
    assert forged.is_error and "snapshot_id does not match" in forged.content[0].text
    assert ok.is_error is False
    items = dump(call(kernel, "library.review.list"))["items"]
    assert [(i["title"], i["tainted"], i["author"], i["writer"]) for i in items] == [
        ("Bản nháp", True, "mcp", "outside_agent")
    ]


def test_a_private_ip_capture_over_mcp_is_held_then_refused_by_the_fetcher(
    kernel: Kernel,
) -> None:
    url = "http://10.0.0.5/admin"
    held = run_with_client(kernel, lambda c: c.call_tool("capture.submit", {"url": url}))
    assert held.structured_content["status"] == "approval_required"
    assert dump(call(kernel, "approvals.list", {"status": "pending"}))["approvals"]
    queued = decide(kernel, held.structured_content["approval_id"], "approve")["result"]
    status = CapturePipeline(kernel, HttpFetcher()).process(UUID(queued["snapshot_id"]))
    assert status.status == "failed"
    assert status.failed_step == "fetch" and status.failure_code == "blocked_address"
    assert status.error is not None and "own network" in status.error  # plain reason, no host


MODERN_META = {
    types.PROTOCOL_VERSION_META_KEY: "2026-07-28",
    types.CLIENT_INFO_META_KEY: {"name": "opencode", "version": "2.5.1"},
    types.CLIENT_CAPABILITIES_META_KEY: {},
}


InStream = MemoryObjectSendStream[SessionMessage | Exception]
OutStream = MemoryObjectReceiveStream[SessionMessage]


def run_stdio_scenario(
    kernel: Kernel,
    scenario: Callable[[InStream, OutStream], Awaitable[Any]],
    *,
    middleware: list[ServerMiddleware[Any]] | None = None,
) -> Any:
    server: Server[Any] = build_server(kernel)
    if middleware:
        server.middleware.extend(middleware)

    async def main() -> Any:
        in_send, in_recv = anyio.create_memory_object_stream[SessionMessage | Exception](0)
        out_send, out_recv = anyio.create_memory_object_stream[SessionMessage](0)
        async with server.lifespan(server) as lifespan_state:
            async with anyio.create_task_group() as tg:
                tg.start_soon(
                    _serve_stdio,
                    server,
                    in_recv,
                    out_send,
                    lifespan_state,
                    server.create_initialization_options(),
                )
                try:
                    with anyio.fail_after(5):
                        return await scenario(in_send, out_recv)
                finally:
                    await in_send.aclose()
                    tg.cancel_scope.cancel()

    return anyio.run(main)


class HoldDiscover:
    async def __call__(
        self, ctx: ServerRequestContext[Any, Any], call_next: CallNext
    ) -> HandlerResult:
        if ctx.method == "server/discover":
            await anyio.sleep_forever()
        return await call_next(ctx)


async def send_json(
    send: InStream,
    message: types.JSONRPCRequest | types.JSONRPCNotification,
) -> None:
    await send.send(SessionMessage(message))


def test_a_legacy_initialize_after_a_modern_probe_is_accepted(kernel: Kernel) -> None:
    discover = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="server-discover-probe-1",
        method="server/discover",
        params={"_meta": MODERN_META},
    )
    initialize = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="init-1",
        method="initialize",
        params={
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "opencode", "version": "2.5.1"},
        },
    )

    async def scenario(send: InStream, recv: OutStream) -> list[types.JSONRPCMessage]:
        # The client stopped waiting for its probe and fell back on the same connection.
        await send_json(send, discover)
        await send_json(send, initialize)
        replies = [(await recv.receive()).message for _ in range(2)]
        await send_json(
            send,
            types.JSONRPCNotification(jsonrpc="2.0", method="notifications/initialized"),
        )
        await send_json(
            send,
            types.JSONRPCRequest(jsonrpc="2.0", id="tools-1", method="tools/list"),
        )
        replies.append((await recv.receive()).message)
        return replies

    discovered, initialized, tools = run_stdio_scenario(kernel, scenario)
    assert isinstance(discovered, types.JSONRPCResponse)
    assert discovered.id == "server-discover-probe-1"
    assert "2026-07-28" in discovered.result["supportedVersions"]
    assert isinstance(initialized, types.JSONRPCResponse)
    assert initialized.id == "init-1"
    assert initialized.result["protocolVersion"] == "2025-11-25"
    assert initialized.result["serverInfo"]["name"] == "studiolo"
    assert isinstance(tools, types.JSONRPCResponse)
    assert "search.query" in {tool["name"] for tool in tools.result["tools"]}


def test_a_modern_client_stays_on_the_modern_protocol_after_discover(kernel: Kernel) -> None:
    discover = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="server-discover-probe-1",
        method="server/discover",
        params={"_meta": MODERN_META},
    )
    list_tools = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="modern-1",
        method="tools/list",
        params={"_meta": MODERN_META},
    )

    async def scenario(send: InStream, recv: OutStream) -> list[types.JSONRPCMessage]:
        await send_json(send, discover)
        await send_json(send, list_tools)
        return [(await recv.receive()).message for _ in range(2)]

    discovered, tools = run_stdio_scenario(kernel, scenario)
    assert isinstance(discovered, types.JSONRPCResponse)
    assert "2026-07-28" in discovered.result["supportedVersions"]
    assert isinstance(tools, types.JSONRPCResponse)
    assert tools.id == "modern-1"
    assert tools.result["resultType"] == "complete"
    assert "search.query" in {tool["name"] for tool in tools.result["tools"]}


def test_a_cancelled_modern_probe_still_accepts_a_legacy_initialize(kernel: Kernel) -> None:
    discover = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="server-discover-probe-1",
        method="server/discover",
        params={"_meta": MODERN_META},
    )
    cancel = types.JSONRPCNotification(
        jsonrpc="2.0",
        method="notifications/cancelled",
        params={"requestId": "server-discover-probe-1", "reason": "probe timed out"},
    )
    initialize = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="init-1",
        method="initialize",
        params={
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "opencode", "version": "2.5.1"},
        },
    )

    async def scenario(send: InStream, recv: OutStream) -> list[types.JSONRPCMessage]:
        await send_json(send, discover)
        await send_json(send, cancel)
        await send_json(send, initialize)
        initialized = (await recv.receive()).message
        await send_json(
            send,
            types.JSONRPCNotification(jsonrpc="2.0", method="notifications/initialized"),
        )
        await send_json(
            send,
            types.JSONRPCRequest(jsonrpc="2.0", id="tools-1", method="tools/list"),
        )
        tools = (await recv.receive()).message
        return [initialized, tools]

    initialized, tools = run_stdio_scenario(kernel, scenario, middleware=[HoldDiscover()])
    assert isinstance(initialized, types.JSONRPCResponse)
    assert initialized.id == "init-1"
    assert initialized.result["serverInfo"]["name"] == "studiolo"
    assert isinstance(tools, types.JSONRPCResponse)
    assert "search.query" in {tool["name"] for tool in tools.result["tools"]}


def test_a_modern_client_that_disconnects_closes_the_write_stream(kernel: Kernel) -> None:
    discover = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="server-discover-probe-1",
        method="server/discover",
        params={"_meta": MODERN_META},
    )
    server: Server[Any] = build_server(kernel)

    async def main() -> types.JSONRPCMessage:
        in_send, in_recv = anyio.create_memory_object_stream[SessionMessage | Exception](0)
        out_send, out_recv = anyio.create_memory_object_stream[SessionMessage](0)
        reply: types.JSONRPCMessage | None = None
        async with server.lifespan(server) as lifespan_state:
            async with anyio.create_task_group() as tg:
                tg.start_soon(
                    _serve_stdio,
                    server,
                    in_recv,
                    out_send,
                    lifespan_state,
                    server.create_initialization_options(),
                )
                await send_json(in_send, discover)
                reply = (await out_recv.receive()).message
                await in_send.aclose()
                with anyio.fail_after(5), pytest.raises(anyio.EndOfStream):
                    await out_recv.receive()
        assert reply is not None
        return reply

    discovered = anyio.run(main)
    assert isinstance(discovered, types.JSONRPCResponse)
    assert discovered.id == "server-discover-probe-1"


def test_a_legacy_initialize_first_still_works(kernel: Kernel) -> None:
    initialize = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="init-1",
        method="initialize",
        params={
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "opencode", "version": "2.5.1"},
        },
    )

    async def scenario(send: InStream, recv: OutStream) -> list[types.JSONRPCMessage]:
        await send_json(send, initialize)
        initialized = (await recv.receive()).message
        await send_json(
            send,
            types.JSONRPCNotification(jsonrpc="2.0", method="notifications/initialized"),
        )
        await send_json(
            send,
            types.JSONRPCRequest(jsonrpc="2.0", id="tools-1", method="tools/list"),
        )
        tools = (await recv.receive()).message
        return [initialized, tools]

    initialized, tools = run_stdio_scenario(kernel, scenario)
    assert isinstance(initialized, types.JSONRPCResponse)
    assert initialized.id == "init-1"
    assert initialized.result["serverInfo"]["name"] == "studiolo"
    assert isinstance(tools, types.JSONRPCResponse)
    assert "search.query" in {tool["name"] for tool in tools.result["tools"]}


def test_more_than_eight_notifications_before_initialize_are_dropped(kernel: Kernel) -> None:
    initialize = types.JSONRPCRequest(
        jsonrpc="2.0",
        id="init-1",
        method="initialize",
        params={
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "opencode", "version": "2.5.1"},
        },
    )

    async def scenario(send: InStream, recv: OutStream) -> types.JSONRPCMessage:
        for i in range(PRE_REQUEST_REPLAY_LIMIT + 3):
            await send_json(
                send,
                types.JSONRPCNotification(
                    jsonrpc="2.0",
                    method="notifications/progress",
                    params={"progressToken": i, "progress": i},
                ),
            )
        await send_json(send, initialize)
        initialized = (await recv.receive()).message
        await send_json(
            send,
            types.JSONRPCNotification(jsonrpc="2.0", method="notifications/initialized"),
        )
        await send_json(
            send,
            types.JSONRPCRequest(jsonrpc="2.0", id="tools-1", method="tools/list"),
        )
        tools = (await recv.receive()).message
        assert isinstance(tools, types.JSONRPCResponse)
        assert "search.query" in {tool["name"] for tool in tools.result["tools"]}
        return initialized

    initialized = run_stdio_scenario(kernel, scenario)
    assert isinstance(initialized, types.JSONRPCResponse)
    assert initialized.id == "init-1"


def test_only_a_bounded_lead_is_buffered_before_the_opening_request() -> None:
    async def main() -> tuple[types.JSONRPCRequest | None, int]:
        send, recv = anyio.create_memory_object_stream[SessionMessage | Exception](
            2 * PRE_REQUEST_REPLAY_LIMIT
        )
        for i in range(PRE_REQUEST_REPLAY_LIMIT + 3):
            send.send_nowait(
                SessionMessage(
                    types.JSONRPCNotification(
                        jsonrpc="2.0",
                        method="notifications/progress",
                        params={"progressToken": i, "progress": i},
                    )
                )
            )
        send.send_nowait(SessionMessage(types.JSONRPCRequest(jsonrpc="2.0", id=1, method="ping")))
        send.close()
        opening, buffered = await _read_opening_request(recv)
        return opening, len(buffered)

    opening, count = anyio.run(main)
    assert opening is not None and opening.method == "ping"
    assert count == PRE_REQUEST_REPLAY_LIMIT + 1


def test_tool_names_must_be_valid_mcp_names(kernel: Kernel) -> None:
    @kernel.registry.action(
        name="bad name!",
        input=Empty,
        output=Empty,
        permission=Permission.READ,
        surfaces=frozenset({Surface.MCP}),
    )
    def bad(ctx: ActionContext, data: Empty) -> Empty:
        """Never exposed."""
        return data

    with pytest.raises(ValueError, match="not a valid MCP tool name"):
        build_server(kernel)


def test_board_cards_are_gated_and_movable_over_mcp(kernel: Kernel) -> None:
    names = {s.name for s in kernel.registry.for_surface(Surface.MCP)}
    create, move = "board.tasks.create", "board.tasks.move"
    assert {create, move} <= names
    held = run_with_client(kernel, lambda c: c.call_tool(create, {"title": "Ôn thi"}))
    assert held.structured_content["status"] == "approval_required"
    result = decide(kernel, held.structured_content["approval_id"], "approve")["result"]
    schema = kernel.registry.get(move).input_model.model_json_schema()
    payload: dict[str, Any] = {"id": result["id"]}
    for field in schema.get("required", []):
        if field != "id":
            payload[field] = (schema["properties"][field].get("enum") or ["todo"])[0]
    moved = run_with_client(kernel, lambda c: c.call_tool(move, payload))
    assert moved.structured_content["status"] == "approval_required"
    assert (
        decide(kernel, moved.structured_content["approval_id"], "approve")["status"] == "approved"
    )


def test_bearer_matching_is_strict_about_scheme_and_token() -> None:
    token = b"abc"
    assert bearer_matches(b"Bearer abc", token)
    assert bearer_matches(b"bearer abc", token)  # the scheme is case-insensitive
    assert not bearer_matches(b"Bearer", token)  # no token
    assert not bearer_matches(b"Bearer ", token)
    assert not bearer_matches(b"abc", token)  # no scheme
    assert not bearer_matches(b"Basic abc", token)
    assert not bearer_matches(b"Bearer abd", token)
    assert not bearer_matches(None, token)


def test_run_http_does_not_publish_a_token_when_the_port_is_taken() -> None:
    published: list[bool] = []
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]
        with pytest.raises(OSError):  # noqa: PT011
            run_http(Server("x"), TOKEN, port, lambda: published.append(True))
    assert published == []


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


def test_http_accepts_a_lowercase_bearer_scheme(kernel: Kernel) -> None:
    headers = {"Authorization": f"bearer {TOKEN}", "Origin": f"http://localhost:{PORT}"}
    assert post(kernel, headers) == 200
    assert post(kernel, {"Authorization": "Bearer"}) == 401
    assert post(kernel, {"Authorization": TOKEN}) == 401
