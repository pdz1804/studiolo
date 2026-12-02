"""Health payload shared by the API and the generated client."""

from typing import Literal

from pydantic import BaseModel


class HealthResponse(BaseModel):
    """Liveness answer of the local server."""

    status: Literal["ok"]
    version: str
