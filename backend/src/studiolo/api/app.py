"""FastAPI app factory."""

import contextlib
import logging
from collections.abc import AsyncGenerator, Sequence
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from starlette.middleware.trustedhost import TrustedHostMiddleware

from studiolo import __version__
from studiolo.api.actions import mount_actions
from studiolo.api.events import router as events_router
from studiolo.api.health import router as health_router
from studiolo.api.problems import install_problem_handlers
from studiolo.api.security import (
    SecurityMiddleware,
    new_token,
    ui_ports_from_env,
    write_token_file,
)
from studiolo.kernel import ActionRegistry, Kernel, register_system_actions
from studiolo.storage.paths import StudioloHome

# The server is loopback-only; rejecting other Host headers blocks DNS-rebinding from web pages.
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
DEFAULT_PORT = 8000
log = logging.getLogger(__name__)


def default_registry() -> ActionRegistry:
    """Registry with the kernel's own actions; features add theirs here as they land."""
    registry = ActionRegistry()
    register_system_actions(registry)
    return registry


def create_app(
    home: Path | None = None,
    *,
    serve_port: int = DEFAULT_PORT,
    ui_ports: Sequence[int] | None = None,
    registry: ActionRegistry | None = None,
) -> FastAPI:
    """Build the application. Routes come from the registry; the database opens on startup.

    Nothing here touches disk, so exporting the OpenAPI document has no side effects.
    """
    registry = registry or default_registry()
    origin_ports = ui_ports_from_env() if ui_ports is None else tuple(ui_ports)
    token = new_token()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        data_home = StudioloHome.resolve(home)
        kernel = Kernel(data_home, registry)
        write_token_file(data_home.token_path, token)
        app.state.kernel = kernel
        try:
            yield
        finally:
            kernel.close()
            with contextlib.suppress(OSError):
                data_home.token_path.unlink()  # a stale token must not outlive its server

    app = FastAPI(title="Studiolo", version=__version__, lifespan=lifespan)
    app.state.token = token
    app.state.registry = registry
    # Added last = outermost: Host (400) is checked before Origin (403) and token (401).
    app.add_middleware(
        SecurityMiddleware, token=token, serve_port=serve_port, ui_ports=origin_ports
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
    install_problem_handlers(app)
    app.include_router(health_router, prefix="/api")
    app.include_router(events_router, prefix="/api")
    mount_actions(app, registry)
    return app
