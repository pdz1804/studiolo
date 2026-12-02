"""Model Profile shapes: what the Settings screen reads and writes (never an API key)."""

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Provider = Literal["anthropic", "openai", "google", "ollama", "openai_compatible"]
# The three profiles every installation shows; owners can add more.
DEFAULT_PROFILES = ("fast", "deep", "offline")
_NAME = re.compile(r"^[a-z][a-z0-9-]{0,31}$")


class ProfileView(BaseModel):
    """One profile as the UI sees it. `key_set` says a key exists; the key is never returned."""

    name: str
    provider: Provider | None = None
    model: str = ""
    base_url: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    # Where the active definition comes from: the app database, the environment, or nowhere yet.
    source: Literal["database", "environment", "none"] = "none"
    key_set: bool = False
    # False for providers that need no key (a local server).
    needs_key: bool = True
    usable: bool = False


class ProfilesListInput(BaseModel):
    """No filter."""


class ProfilesListOutput(BaseModel):
    """Every profile: the three defaults first, then the owner's own."""

    profiles: list[ProfileView]


class ProfileSaveInput(BaseModel):
    """Create or replace a profile. The key is set separately and goes to the OS keychain."""

    name: str
    provider: Provider
    model: str = Field(min_length=1, max_length=200)
    base_url: str | None = Field(default=None, max_length=500)
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=200_000)

    @field_validator("name")
    @classmethod
    def _name_shape(cls, value: str) -> str:
        if not _NAME.match(value):
            raise ValueError("use 1-32 lowercase letters, digits or dashes, starting with a letter")
        return value

    @field_validator("model")
    @classmethod
    def _model_clean(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("a model id is required")
        return cleaned

    @field_validator("base_url")
    @classmethod
    def _url_clean(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip()
        if not cleaned:
            return None
        if not cleaned.startswith(("http://", "https://")):
            raise ValueError("the base URL must start with http:// or https://")
        return cleaned


class ProfileNameInput(BaseModel):
    """Target one profile by name."""

    name: str


class ProfileKeyInput(BaseModel):
    """Store a provider key in the OS keychain."""

    provider: Provider
    key: str = Field(min_length=1, max_length=2000, repr=False)


class ProfileKeyClearInput(BaseModel):
    """Remove a provider key from the OS keychain."""

    provider: Provider


class ProfileDeleteOutput(BaseModel):
    """A profile was removed (a default one simply becomes unconfigured)."""

    name: str


class ProfileKeyOutput(BaseModel):
    """Whether a key now exists for the provider."""

    provider: Provider
    key_set: bool


class ProfileTestOutput(BaseModel):
    """Result of one cheap test call, in plain words."""

    ok: bool
    message: str
    latency_ms: int | None = None
