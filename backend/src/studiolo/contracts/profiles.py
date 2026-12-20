"""Model Profile shapes: what the Settings screen reads and writes (never an API key)."""

import re
from typing import Literal

import httpx
from pydantic import BaseModel, Field, field_validator, model_validator

Provider = Literal["anthropic", "openai", "google", "ollama", "openai_compatible"]
ThinkingLevel = Literal["off", "minimal", "low", "medium", "high", "xhigh", "max"]
# The three profiles every installation shows; owners can add more.
DEFAULT_PROFILES = ("fast", "deep", "offline")
_NAME = re.compile(r"^[a-z][a-z0-9-]{0,31}$")


def normalize_base_url(value: str) -> str:
    """Return the address HTTP clients report: lowercase host, no default port or trailing slash."""
    return str(httpx.URL(value)).rstrip("/")


def _clean_base_url(value: str | None) -> str | None:
    """Trim and normalize a base URL; blank means "the provider's own address"."""
    cleaned = (value or "").strip()
    if not cleaned:
        return None
    if not cleaned.startswith(("http://", "https://")):
        raise ValueError("the base URL must start with http:// or https://")
    try:
        return normalize_base_url(cleaned)
    except httpx.InvalidURL as exc:
        raise ValueError("the base URL is not a valid address") from exc


class ProfileView(BaseModel):
    """One profile as the UI sees it. `key_set` says a key exists; the key is never returned."""

    name: str
    provider: Provider | None = None
    model: str = ""
    base_url: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    # The owner's own price in US dollars per million tokens; None uses shipped prices.
    input_price_per_mtok: float | None = None
    cached_input_price_per_mtok: float | None = None
    output_price_per_mtok: float | None = None
    # The owner's window size in tokens, replacing the unknown default and shipped data.
    window_size: int | None = None
    # How much the model is asked to think; None uses the provider's default ask.
    thinking: ThinkingLevel | None = None
    # False for a model that only lowers its thinking; "off" cannot be saved for it.
    can_turn_thinking_off: bool = True
    # Whether images are sent to this model: the owner's choice, else what is known about it.
    can_read_images: bool = False
    # The owner's choice itself; None leaves it to the model catalogue.
    can_read_images_set: bool | None = None
    # Where the active definition comes from: the app database, the environment, or nowhere yet.
    source: Literal["database", "environment", "none"] = "none"
    key_set: bool = False
    # False for providers that need no key (a local server).
    needs_key: bool = True
    usable: bool = False


class ProfilesListInput(BaseModel):
    """No filter."""


class ProfilesListOutput(BaseModel):
    """Every profile: the three defaults first, then the owner's own.

    `keys` says, per provider, whether the OS keychain holds a key, whether or not a profile uses
    it yet.
    """

    profiles: list[ProfileView]
    keys: dict[Provider, bool]


class ProfileSaveInput(BaseModel):
    """Create or replace a profile. The key is set separately and goes to the OS keychain."""

    name: str
    provider: Provider
    model: str = Field(min_length=1, max_length=200)
    base_url: str | None = Field(default=None, max_length=500)
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=200_000)
    # US dollars per million tokens. Set input and output together; cached input is optional.
    input_price_per_mtok: float | None = Field(
        default=None, ge=0, le=1_000_000, allow_inf_nan=False
    )
    cached_input_price_per_mtok: float | None = Field(
        default=None, ge=0, le=1_000_000, allow_inf_nan=False
    )
    output_price_per_mtok: float | None = Field(
        default=None, ge=0, le=1_000_000, allow_inf_nan=False
    )
    window_size: int | None = Field(default=None, ge=1, le=10_000_000)
    thinking: ThinkingLevel | None = None
    # None leaves it to the catalogue. Left out, a saved choice stays while provider and model do.
    can_read_images: bool | None = None

    @model_validator(mode="after")
    def _price_is_complete(self) -> "ProfileSaveInput":
        prices = (
            self.input_price_per_mtok,
            self.cached_input_price_per_mtok,
            self.output_price_per_mtok,
        )
        if any(value is not None for value in prices) and (
            self.input_price_per_mtok is None or self.output_price_per_mtok is None
        ):
            raise ValueError("set both an input price and an output price (cached is optional)")
        return self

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
        return _clean_base_url(value)


class CatalogModel(BaseModel):
    """One model a provider offers: the id to save and a name to show."""

    id: str
    label: str


class ProfileModelsInput(BaseModel):
    """Ask a provider which models it offers.

    `key` is a key the owner has typed but not saved yet: it is used for this one call and never
    stored. Without it the saved key is used.
    """

    provider: Provider
    base_url: str | None = Field(default=None, max_length=500)
    key: str | None = Field(default=None, max_length=2000, repr=False)

    @field_validator("base_url")
    @classmethod
    def _url_clean(cls, value: str | None) -> str | None:
        return _clean_base_url(value)


class ProfileModelsOutput(BaseModel):
    """The provider's chat models, or in plain words why there is no list."""

    models: list[CatalogModel]
    # Whether a key is already saved for this provider (the key itself is never returned).
    key_set: bool
    # Set when the list could not be loaded. No saved or typed key is not a failure.
    message: str | None = None
    # The provider refused the key, so saving it would only replace a key that may still work.
    key_rejected: bool = False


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
