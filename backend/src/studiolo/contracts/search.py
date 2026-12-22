"""Shapes for the search-by-meaning setting and the local model's download."""

from pydantic import BaseModel, Field


class SearchMeaningSettings(BaseModel):
    """Whether notes are searched by meaning, and whether the local model is ready."""

    enabled: bool
    model_ready: bool
    downloading: bool
    error: str | None = None
    downloaded_bytes: int = Field(ge=0)
    total_bytes: int = Field(ge=0)


class SearchMeaningInput(BaseModel):
    """Turn search by meaning on or off."""

    enabled: bool
