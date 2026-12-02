"""Health route."""

from fastapi import APIRouter

from studiolo import __version__
from studiolo.contracts.health import HealthResponse

router = APIRouter(tags=["system"])


@router.get("/health", operation_id="getHealth")
def get_health() -> HealthResponse:
    """Report that the server is up and which version runs."""
    return HealthResponse(status="ok", version=__version__)
