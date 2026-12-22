"""FastAPI app factory."""

import contextlib
import logging
from collections.abc import AsyncGenerator, Callable, Sequence
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from pydantic_ai.models import Model
from starlette.middleware.trustedhost import TrustedHostMiddleware

from studiolo import __version__
from studiolo.agents import register_agent_actions
from studiolo.agents.profile_store import build_model
from studiolo.agents.profiles import FAST
from studiolo.api.actions import mount_actions
from studiolo.api.chat import router as chat_router
from studiolo.api.events import router as events_router
from studiolo.api.health import router as health_router
from studiolo.api.library import router as library_router
from studiolo.api.problems import install_problem_handlers
from studiolo.api.security import (
    SecurityMiddleware,
    new_token,
    ui_ports_from_env,
    write_token_file,
)
from studiolo.api.static import mount_spa
from studiolo.kernel import ActionRegistry, EmbeddingWorker, Kernel, register_system_actions
from studiolo.kernel.kernel import Clock, ModelCatalog
from studiolo.modules.automations import register_automation_actions
from studiolo.modules.automations.scheduler import AutomationScheduler
from studiolo.modules.board import register_board_actions
from studiolo.modules.capture import register_capture_actions
from studiolo.modules.capture.fetch import Fetcher, HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline, CaptureWorker, ModelFactory
from studiolo.modules.chat import files as chat_files
from studiolo.modules.chat import register_chat_actions
from studiolo.modules.library import register_library_actions
from studiolo.modules.settings import register_settings_actions
from studiolo.modules.skills import register_skill_actions
from studiolo.storage.embeddings import Embedder
from studiolo.storage.paths import StudioloHome

# The server is loopback-only; rejecting other Host headers blocks DNS-rebinding from web pages.
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
DEFAULT_PORT = 8000
log = logging.getLogger(__name__)


def default_registry() -> ActionRegistry:
    """Registry with the kernel's own actions; features add theirs here as they land."""
    registry = ActionRegistry()
    register_system_actions(registry)
    register_library_actions(registry)
    register_board_actions(registry)
    register_capture_actions(registry)
    register_agent_actions(registry)
    register_chat_actions(registry)
    register_skill_actions(registry)
    register_automation_actions(registry)
    register_settings_actions(registry)
    return registry


def create_app(
    home: Path | None = None,
    *,
    serve_port: int = DEFAULT_PORT,
    ui_ports: Sequence[int] | None = None,
    registry: ActionRegistry | None = None,
    static_dir: Path | None = None,
    fetcher: Fetcher | None = None,
    model_factory: ModelFactory | None = None,
    embedder: Embedder | None = None,
    model_resolver: Callable[[str], Model] | None = None,
    model_catalog: ModelCatalog | None = None,
    content_security_policy: str | None = None,
    clock: Clock | None = None,
) -> FastAPI:
    """Build the application. Routes come from the registry; the database opens on startup.

    Nothing here touches disk, so exporting the OpenAPI document has no side effects.

    `static_dir` (the built frontend) turns on single-origin serving with cookie auth. `fetcher`,
    `model_factory` and `embedder` default to the real network fetcher, the keychain-backed `fast`
    profile and the env-configured embedder; tests inject scripted ones. `model_resolver` maps a
    Model Profile name to a model (the e2e server scripts it); the default reads Settings.
    `model_catalog` lists a provider's models (scripted there too); the default asks the provider.
    `content_security_policy` is added to the served index page (the desktop shell sets it; plain
    `serve` does not). `clock` replaces the local clock for schedules and review dates (tests).
    """
    registry = registry or default_registry()
    origin_ports = ui_ports_from_env() if ui_ports is None else tuple(ui_ports)
    token = new_token()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        data_home = StudioloHome.resolve(home)
        kernel = Kernel(data_home, registry, embedder, clock)
        write_token_file(data_home.token_path, token)
        app.state.kernel = kernel
        try:
            chat_files.sweep(kernel)  # files a crash or a held-open delete left behind
        except Exception:
            log.exception("could not sweep the attachments folder")
        kernel.model_resolver = model_resolver
        kernel.model_catalog = model_catalog
        pipeline = CapturePipeline(
            kernel, fetcher or HttpFetcher(), model_factory or (lambda: build_model(kernel, FAST))
        )
        worker = CaptureWorker(kernel, pipeline)
        app.state.capture_pipeline = pipeline
        worker.start()
        embedding = EmbeddingWorker(kernel)  # fills vectors after commit, off the write lock
        kernel.embedding_wake = embedding.wake
        embedding.start()
        if kernel.search_by_meaning:
            kernel.ensure_local_model()
        scheduler = AutomationScheduler(kernel)  # runs only while the app is open
        scheduler.start()
        try:
            yield
        finally:
            scheduler.stop()
            embedding.stop()
            worker.stop()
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
    app.include_router(library_router, prefix="/api")
    app.include_router(events_router, prefix="/api")
    app.include_router(chat_router, prefix="/api")
    mount_actions(app, registry)
    if static_dir is not None:
        mount_spa(
            app, static_dir, token, content_security_policy
        )  # last: real routes win over the SPA fallback
    return app
