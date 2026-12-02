"""Opt-in Streamable HTTP transport: loopback only, per-launch bearer token, Origin allow-list."""

import secrets
from typing import Any

import uvicorn
from mcp.server.lowlevel import Server
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

LOOPBACK_HOST = "127.0.0.1"
LOCAL_NAMES = ("127.0.0.1", "localhost")
MCP_PATH = "/mcp"


def allowed_origins(port: int) -> list[str]:
    """Return the only origins a browser may claim: this server's own loopback address."""
    return [f"http://{name}:{port}" for name in LOCAL_NAMES]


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
        supplied = headers.get(b"authorization", b"")
        ok = supplied.startswith(b"Bearer ") and secrets.compare_digest(
            supplied[len(b"Bearer ") :], self._token
        )
        if ok:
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
        allowed_hosts=[f"{name}:{port}" for name in LOCAL_NAMES],
        allowed_origins=allowed_origins(port),
    )
    inner = server.streamable_http_app(
        streamable_http_path=MCP_PATH, transport_security=security, host=LOOPBACK_HOST
    )
    return TokenMiddleware(inner, token)


def run_http(server: Server[Any], token: str, port: int) -> None:
    """Serve MCP over HTTP on 127.0.0.1:`port` until interrupted."""
    app = build_http_app(server, token, port)
    uvicorn.run(app, host=LOOPBACK_HOST, port=port, log_level="warning")
