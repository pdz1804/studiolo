"""FastAPI app factory."""

from fastapi import FastAPI
from starlette.middleware.trustedhost import TrustedHostMiddleware

from studiolo import __version__
from studiolo.api.health import router as health_router

# The server is loopback-only; rejecting other Host headers blocks DNS-rebinding from web pages.
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]


def create_app() -> FastAPI:
    """Build the application; no global state so tests get a fresh app each time."""
    app = FastAPI(title="Studiolo", version=__version__)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
    app.include_router(health_router, prefix="/api")
    return app
