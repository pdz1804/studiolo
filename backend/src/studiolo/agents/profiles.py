"""Model Profiles: agents bind to a profile name (`fast`), never to a raw model id (ADR 0003).

A profile names a provider and a model. Both come from the environment
(`STUDIOLO_<PROFILE>_PROVIDER`, `STUDIOLO_<PROFILE>_MODEL`, optional `STUDIOLO_<PROFILE>_BASE_URL`
for any OpenAI-compatible server). The API key never lives in the repo or the vault: it is read
from the OS keychain through `keyring`, with the environment as the fallback.
"""

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass

import keyring
from keyring.errors import KeyringError
from pydantic_ai.models import Model

from studiolo.contracts.errors import AppError, ErrorCode

log = logging.getLogger(__name__)
KEYRING_SERVICE = "studiolo"
FAST = "fast"
PROVIDERS = ("openai", "anthropic")
# Conventional variable names, tried after the studiolo-specific one.
_KEY_ENV_FALLBACK = {"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY"}
# A local OpenAI-compatible server (Ollama, llama.cpp) needs no key; the SDK still wants a string.
_LOCAL_PLACEHOLDER_KEY = "not-needed"


@dataclass(frozen=True)
class ModelProfile:
    """Which provider and model a named profile resolves to."""

    name: str
    provider: str
    model: str
    base_url: str | None = None


def load_profile(name: str = FAST, env: Mapping[str, str] | None = None) -> ModelProfile:
    """Read a profile from the environment; MODEL_UNAVAILABLE says exactly what is missing."""
    source = os.environ if env is None else env
    prefix = f"STUDIOLO_{name.upper()}_"
    provider = source.get(prefix + "PROVIDER", "").strip().lower()
    model = source.get(prefix + "MODEL", "").strip()
    if not provider or not model:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"model profile '{name}' is not configured: set {prefix}PROVIDER "
            f"({'|'.join(PROVIDERS)}) and {prefix}MODEL",
        )
    if provider not in PROVIDERS:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"unknown provider '{provider}' for profile '{name}' "
            f"(supported: {', '.join(PROVIDERS)})",
        )
    base_url = source.get(prefix + "BASE_URL", "").strip() or None
    return ModelProfile(name=name, provider=provider, model=model, base_url=base_url)


def keyring_user(provider: str) -> str:
    """Return the keychain entry name for a provider's API key."""
    return f"{provider}-api-key"


def store_api_key(provider: str, key: str) -> None:
    """Save a provider key in the OS keychain."""
    try:
        keyring.set_password(KEYRING_SERVICE, keyring_user(provider), key)
    except KeyringError as exc:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE, f"the OS keychain refused the key: {exc}"
        ) from exc


def find_api_key(provider: str, env: Mapping[str, str] | None = None) -> str | None:
    """Look the key up in the OS keychain first, then in the environment."""
    source = os.environ if env is None else env
    try:
        stored = keyring.get_password(KEYRING_SERVICE, keyring_user(provider))
    except KeyringError:  # no usable keychain backend (headless Linux): fall back to the env
        log.warning("no OS keychain available; looking for the key in the environment")
        stored = None
    if stored:
        return stored
    for var in (f"STUDIOLO_{provider.upper()}_API_KEY", _KEY_ENV_FALLBACK[provider]):
        if source.get(var):
            return source[var]
    return None


def resolve_model(profile: ModelProfile, env: Mapping[str, str] | None = None) -> Model:
    """Build the pydantic-ai model for a profile, or raise MODEL_UNAVAILABLE without a key."""
    key = find_api_key(profile.provider, env)
    if key is None and profile.base_url is not None:
        key = _LOCAL_PLACEHOLDER_KEY
    if key is None:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"no API key for provider '{profile.provider}': run `studiolo set-key "
            f"{profile.provider}` (OS keychain) or set STUDIOLO_{profile.provider.upper()}_API_KEY",
        )
    if profile.provider == "anthropic":
        from pydantic_ai.models.anthropic import AnthropicModel
        from pydantic_ai.providers.anthropic import AnthropicProvider

        return AnthropicModel(
            profile.model, provider=AnthropicProvider(api_key=key, base_url=profile.base_url)
        )
    from pydantic_ai.models.openai import OpenAIChatModel
    from pydantic_ai.providers.openai import OpenAIProvider

    return OpenAIChatModel(
        profile.model, provider=OpenAIProvider(api_key=key, base_url=profile.base_url)
    )
