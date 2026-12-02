"""Request guards for /api: same-origin check and the per-launch bearer token.

The Host allow-list (DNS-rebinding defence) is a separate middleware that runs first.
"""

import contextlib
import os
import secrets
import subprocess
from collections.abc import Sequence
from http.cookies import CookieError, SimpleCookie
from pathlib import Path

from starlette.types import ASGIApp, Receive, Scope, Send

from studiolo.api.problems import problem_response
from studiolo.contracts.errors import AppError, ErrorCode

PUBLIC_PATHS = frozenset({"/api/health"})
# HttpOnly cookie that carries the token when the backend serves the UI itself (no dev proxy).
COOKIE_NAME = "studiolo_session"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# Ports the browser UI may be served from besides the API port: vite dev and vite preview.
DEV_PORTS = (5173, 4173)
LOCAL_HOSTS = ("127.0.0.1", "localhost")


UI_PORTS_ENV = "STUDIOLO_UI_PORTS"


def ui_ports_from_env() -> tuple[int, ...]:
    """Ports the UI may be served from: `STUDIOLO_UI_PORTS` (comma list) or the dev defaults."""
    raw = os.environ.get(UI_PORTS_ENV)
    if raw is None or not raw.strip():
        return DEV_PORTS
    try:
        ports = tuple(int(item) for item in raw.split(",") if item.strip())
    except ValueError as exc:
        raise ValueError(f"{UI_PORTS_ENV} must be comma-separated ports, got {raw!r}") from exc
    if any(not 0 < port < 65536 for port in ports):
        raise ValueError(f"{UI_PORTS_ENV} has a port outside 1-65535: {raw!r}")
    return ports


def allowed_origins(serve_port: int, ui_ports: Sequence[int] = DEV_PORTS) -> frozenset[str]:
    """Return the only origins a browser may send: the app itself on loopback.

    The API's own port is always allowed; `ui_ports` adds the dev server, a desktop shell, etc.
    """
    ports = {serve_port, *ui_ports}
    return frozenset(f"http://{host}:{port}" for host in LOCAL_HOSTS for port in ports)


def new_token() -> str:
    """Mint the per-launch API token."""
    return secrets.token_urlsafe(32)


def write_token_file(path: Path, token: str) -> None:
    """Write the token readable by the current user only (0600; icacls on Windows, best effort)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(token)
    if os.name == "nt":
        user = os.environ.get("USERNAME", "")
        if user:
            # Best effort: the data dir sits in the user profile, whose ACL is already user-only.
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                subprocess.run(
                    ["icacls", str(path), "/inheritance:r", "/grant:r", f"{user}:F"],
                    check=False,
                    capture_output=True,
                    timeout=10,
                )


class SecurityMiddleware:
    """Pure ASGI (no response buffering, so SSE streams untouched)."""

    def __init__(
        self, app: ASGIApp, token: str, serve_port: int, ui_ports: Sequence[int] = DEV_PORTS
    ) -> None:
        """Remember the launch token and the allowed origins."""
        self.app = app
        self._token = token.encode()
        self._origins = allowed_origins(serve_port, ui_ports)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Reject foreign origins (403) and missing or wrong tokens (401) on /api."""
        if scope["type"] == "websocket":
            # No websocket route exists; refuse instead of letting one bypass the token check.
            await send({"type": "websocket.close", "code": 1008})
            return
        path = scope["path"] if scope["type"] == "http" else ""
        if not path.startswith("/api"):
            await self.app(scope, receive, send)
            return
        headers = {k.lower(): v for k, v in scope["headers"]}
        origin = headers.get(b"origin")
        error: AppError | None = None
        if origin is not None and origin.decode("latin-1") not in self._origins:
            error = AppError(ErrorCode.FORBIDDEN_ORIGIN, "request origin is not allowed")
        elif path not in PUBLIC_PATHS:
            error = self._authenticate(scope["method"], headers, origin)
        if error is not None:
            response = problem_response(error.to_problem())
            if error.code is ErrorCode.UNAUTHORIZED:
                response.headers["WWW-Authenticate"] = "Bearer"
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)

    def _authenticate(
        self, method: str, headers: dict[bytes, bytes], origin: bytes | None
    ) -> AppError | None:
        """Accept the bearer header, or the session cookie (which also demands a proven origin).

        A cookie rides along on any request the browser makes, so for a cookie-authenticated
        state-changing request the Origin header must be present (and was already checked to be
        ours). A bearer header is never sent by a foreign page, so it needs no such proof.
        """
        if self._token_ok(headers.get(b"authorization")):
            return None
        if self._cookie_ok(headers.get(b"cookie")):
            if method.upper() in SAFE_METHODS or origin is not None:
                return None
            return AppError(ErrorCode.FORBIDDEN_ORIGIN, "cookie requests must carry an Origin")
        return AppError(ErrorCode.UNAUTHORIZED, "missing or invalid bearer token")

    def _cookie_ok(self, header: bytes | None) -> bool:
        if header is None:
            return False
        jar: SimpleCookie = SimpleCookie()
        try:
            jar.load(header.decode("latin-1"))
        except CookieError:
            return False
        morsel = jar.get(COOKIE_NAME)
        return morsel is not None and secrets.compare_digest(morsel.value.encode(), self._token)

    def _token_ok(self, header: bytes | None) -> bool:
        if header is None or not header.startswith(b"Bearer "):
            return False
        return secrets.compare_digest(header[len(b"Bearer ") :], self._token)
