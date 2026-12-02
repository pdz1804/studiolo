"""Loopback transport guards shared by the HTTP API and the MCP HTTP server.

One definition of the launch token, the bearer check and the allowed origins, so the two
network surfaces can never drift apart.
"""

import contextlib
import os
import secrets
import subprocess
from collections.abc import Sequence
from pathlib import Path

LOCAL_HOSTS = ("127.0.0.1", "localhost")
BEARER_SCHEME = b"bearer"


def new_token() -> str:
    """Mint a per-launch token."""
    return secrets.token_urlsafe(32)


def allowed_origins(port: int, extra_ports: Sequence[int] = ()) -> frozenset[str]:
    """Return the only origins a browser may send: loopback on `port` and any `extra_ports`."""
    ports = {port, *extra_ports}
    return frozenset(f"http://{host}:{p}" for host in LOCAL_HOSTS for p in ports)


def allowed_hosts(port: int) -> list[str]:
    """Return the Host header values that name this loopback server."""
    return [f"{host}:{port}" for host in LOCAL_HOSTS]


def bearer_matches(header: bytes | None, token: bytes) -> bool:
    """Check for `Bearer <token>`: the scheme is case-insensitive, the token compared safely."""
    if header is None:
        return False
    scheme, _, supplied = header.partition(b" ")
    if scheme.lower() != BEARER_SCHEME or not supplied:
        return False
    return secrets.compare_digest(supplied.strip(), token)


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
