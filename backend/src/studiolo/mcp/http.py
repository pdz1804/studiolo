"""Opt-in Streamable HTTP transport: loopback only, per-launch bearer token, Origin allow-list."""

import socket
from collections.abc import Callable
from typing import Any

import uvicorn
from mcp.server.lowlevel import Server
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from studiolo.kernel.transport_security import allowed_hosts, allowed_origins, bearer_matches

LOOPBACK_HOST = "127.0.0.1"
MCP_PATH = "/mcp"


class TokenMiddleware:
    """Pure ASGI bearer-token guard; a request without the launch token never reaches MCP."""

    def __init__(self, app: ASGIApp, token: str) -> None:
        """Remember the launch token."""
        self.app = app
        self._token = token.encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Answer 401 unless the Authorization header carries the token."""
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = {k.lower(): v for k, v in scope["headers"]}
        if bearer_matches(headers.get(b"authorization"), self._token):
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        response = JSONResponse(
            {"error": "missing or invalid bearer token"},
            status_code=401,
            headers={"WWW-Authenticate": "Bearer"},
        )
        await response(scope, receive, send)


def build_http_app(server: Server[Any], token: str, port: int) -> ASGIApp:
    """Build the MCP Streamable HTTP app behind the Origin/Host checks and the token guard.

    The token guard runs first (401 without it); with a valid token the SDK still refuses a foreign
    Origin (403) or Host (421), which is the DNS-rebinding defence.
    """
    security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=allowed_hosts(port),
        allowed_origins=sorted(allowed_origins(port)),
    )
    inner = server.streamable_http_app(
        streamable_http_path=MCP_PATH, transport_security=security, host=LOOPBACK_HOST
    )
    return TokenMiddleware(inner, token)


def bind_loopback(port: int) -> socket.socket:
    """Bind a listening socket on 127.0.0.1:`port`; raises OSError when it is taken."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind((LOOPBACK_HOST, port))
        sock.listen()
    except OSError:
        sock.close()
        raise
    return sock


def run_http(
    server: Server[Any], token: str, port: int, on_bound: Callable[[], None] | None = None
) -> None:
    """Serve MCP over HTTP on 127.0.0.1:`port` until interrupted.

    The port is bound first and `on_bound` runs only then, so a token file is never published for
    a server that failed to start.
    """
    sock = bind_loopback(port)
    try:
        if on_bound is not None:
            on_bound()
        config = uvicorn.Config(
            build_http_app(server, token, port), host=LOOPBACK_HOST, port=port, log_level="warning"
        )
        uvicorn.Server(config).run(sockets=[sock])
    finally:
        sock.close()
