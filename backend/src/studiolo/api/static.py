"""Serve the built frontend from the backend (single-origin mode) and hand it the session token.

The index response sets the per-launch token as an HttpOnly, SameSite=Strict cookie scoped to
`/api`, so page JavaScript never sees it, yet the browser sends it on fetch and EventSource calls.
The Host allow-list and the Origin check in `security.py` still guard every /api request.
"""

import os
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse

from studiolo.api.security import COOKIE_NAME
from studiolo.contracts.errors import AppError, ErrorCode

STATIC_DIR_ENV = "STUDIOLO_STATIC_DIR"
# api/static.py -> api -> studiolo -> src -> backend -> repo root
_REPO_ROOT = Path(__file__).resolve().parents[4]
IMMUTABLE = "public, max-age=31536000, immutable"
# Sent with the index page by the desktop shell: only this origin's scripts, styles, API and
# SSE may load or be contacted; no plugins, no framing, no foreign form targets or base URLs.
# style-src keeps 'unsafe-inline' because React sets `style` attributes on elements; scripts stay
# strictly self-hosted, which is what blocks injection.
DESKTOP_CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
    "object-src 'none'; worker-src 'self'; frame-src 'none'; frame-ancestors 'none'; "
    "base-uri 'none'; form-action 'self'"
)


def default_static_dir() -> Path:
    """Locate the built frontend: `STUDIOLO_STATIC_DIR`, else `<repo>/frontend/dist`.

    The directory is read per request, so it may be built after the server starts.
    """
    override = os.environ.get(STATIC_DIR_ENV, "").strip()
    return Path(override) if override else _REPO_ROOT / "frontend" / "dist"


def mount_spa(app: FastAPI, dist: Path, token: str, csp: str | None = None) -> None:
    """Add a catch-all GET route that serves files from `dist` with an index.html fallback.

    Call after every API router, so real routes win. Unknown `/api/*` paths stay JSON problems.
    The directory is read per request, so a rebuild is picked up without a restart. `csp`, when
    given, is sent as the Content-Security-Policy header of the index page.
    """
    root = dist.resolve()
    root_str = str(root)
    root_prefix = root_str + os.sep  # a sibling folder like "dist-old" must not match "dist"

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str, request: Request) -> Response:
        if path == "api" or path.startswith("api/"):
            raise AppError(ErrorCode.NOT_FOUND, "no such API route")
        # Normalise first and refuse anything outside `root` before touching the filesystem, so a
        # crafted path (`../`, absolute, drive letter) is never even probed for existence.
        full = os.path.realpath(os.path.join(root_str, path))
        inside = path not in ("", "index.html") and full.startswith(root_prefix)
        target = Path(full) if inside else None
        if target is not None and target.is_file():
            cache = IMMUTABLE if path.startswith("assets/") else "no-cache"
            return FileResponse(target, headers={"Cache-Control": cache})
        index = root / "index.html"
        if not index.is_file():
            raise AppError(ErrorCode.NOT_FOUND, "the frontend has not been built (pnpm build)")
        response = FileResponse(index, headers={"Cache-Control": "no-store"})
        if csp is not None:
            response.headers["Content-Security-Policy"] = csp
        # Browsers always say how the page was reached. A page opened from another site (an
        # iframe or a cross-site link) is still served but gets no session. Clients that send no
        # header (curl, test tools) are not browsers and are let through.
        fetch_site = request.headers.get("sec-fetch-site")
        if fetch_site is None or fetch_site in ("none", "same-origin"):
            response.set_cookie(
                COOKIE_NAME, token, httponly=True, samesite="strict", path="/api", secure=False
            )
        return response
