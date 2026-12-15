"""Model Profiles: agents bind to a profile name (`fast`), never to a raw model id (ADR 0003).

A profile names a provider, a model and optional sampling limits. The owner edits profiles in
Settings; they live in the app database (`profile_store`). The environment
(`STUDIOLO_<PROFILE>_PROVIDER`, `_MODEL`, optional `_BASE_URL`) stays as an override for CI and
tests. Resolution order is database, then environment, then nothing.

The API key never lives in the repo, the database or the vault: it is read from the OS keychain
through `keyring`, with the environment as the fallback.
"""

import logging
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass

import keyring
from keyring.errors import KeyringError, PasswordDeleteError
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.models import Model
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.settings import ModelSettings, ThinkingEffort

from studiolo.contracts.errors import AppError, ErrorCode

log = logging.getLogger(__name__)
KEYRING_SERVICE = "studiolo"
FAST = "fast"
PROVIDERS = ("anthropic", "openai", "google", "ollama", "openai_compatible")
# Providers that run without a key (a local server); the SDKs still want a string.
KEYLESS = frozenset({"ollama"})
# Conventional variable names, tried after the studiolo-specific one.
_KEY_ENV_FALLBACK = {
    "openai": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "google": "GOOGLE_API_KEY",
}
LOCAL_PLACEHOLDER_KEY = "not-needed"
OLLAMA_DEFAULT_URL = "http://localhost:11434/v1"
_warned_no_keychain = False


def _env_hint(provider: str) -> str:
    return f"set STUDIOLO_{provider.upper()}_API_KEY in the environment instead"


@dataclass(frozen=True)
class ModelProfile:
    """Which provider and model a named profile resolves to."""

    name: str
    provider: str
    model: str
    base_url: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None


def load_profile(name: str = FAST, env: Mapping[str, str] | None = None) -> ModelProfile:
    """Read a profile from the environment; MODEL_UNAVAILABLE says exactly what is missing."""
    found = env_profile(name, env)
    if found is None:
        prefix = f"STUDIOLO_{name.upper()}_"
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"model profile '{name}' is not configured: set it in Settings, or set "
            f"{prefix}PROVIDER ({'|'.join(PROVIDERS)}) and {prefix}MODEL",
        )
    return found


def env_profile(name: str, env: Mapping[str, str] | None = None) -> ModelProfile | None:
    """Return the environment's definition of `name`, or None when it sets nothing for it."""
    source = os.environ if env is None else env
    prefix = f"STUDIOLO_{re.sub(r'[^A-Za-z0-9]', '_', name).upper()}_"
    provider = source.get(prefix + "PROVIDER", "").strip().lower()
    model = source.get(prefix + "MODEL", "").strip()
    if not provider and not model:
        return None
    if not provider or not model:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"model profile '{name}' is half configured: set both {prefix}PROVIDER "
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
            ErrorCode.MODEL_UNAVAILABLE,
            f"the OS keychain refused the key; {_env_hint(provider)}",
        ) from exc


def clear_api_key(provider: str) -> None:
    """Remove a provider key from the OS keychain (missing is fine)."""
    try:
        keyring.delete_password(KEYRING_SERVICE, keyring_user(provider))
    except PasswordDeleteError:
        return
    except KeyringError as exc:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"the OS keychain refused the change; {_env_hint(provider)}",
        ) from exc


def find_api_key(provider: str, env: Mapping[str, str] | None = None) -> str | None:
    """Look the key up in the OS keychain first, then in the environment."""
    source = os.environ if env is None else env
    try:
        stored = keyring.get_password(KEYRING_SERVICE, keyring_user(provider))
    except KeyringError:  # no usable keychain backend (headless Linux): fall back to the env
        global _warned_no_keychain
        if not _warned_no_keychain:
            _warned_no_keychain = True
            log.warning("no OS keychain available; looking for keys in the environment")
        stored = None
    if stored:
        return stored
    variables = [f"STUDIOLO_{provider.upper()}_API_KEY"]
    if provider in _KEY_ENV_FALLBACK:
        variables.append(_KEY_ENV_FALLBACK[provider])
    for var in variables:
        if source.get(var):
            return source[var]
    return None


def key_available(provider: str, env: Mapping[str, str] | None = None) -> bool:
    """Whether a call to this provider could authenticate (keyless local providers always can)."""
    return provider in KEYLESS or find_api_key(provider, env) is not None


# Anthropic thinking budgets, largest first (the sizes pydantic-ai maps these levels to). The budget
# is part of `max_tokens`, so a level is used only when the answer keeps at least as much room.
_ANTHROPIC_LEVELS: tuple[tuple[ThinkingEffort, int], ...] = (
    ("medium", 10_000),
    ("low", 2_048),
    ("minimal", 1_024),
)


def _thinking_settings(profile: ModelProfile) -> ModelSettings:
    """Ask the provider to share its thinking summary, where it can, and nothing otherwise.

    pydantic-ai drops these for a model that cannot think (`supports_thinking` in its profile; for
    OpenAI and Google a model that does not think by default), so a non-reasoning model is safe.
    An owner-chosen address (`base_url`, Ollama, OpenAI-compatible servers) may be any server, so
    nothing is sent there. A provider that returns no thinking simply streams none.
    """
    if profile.base_url is not None:
        return ModelSettings()
    if profile.provider == "google":
        return ModelSettings(thinking_summary=True)
    if profile.provider == "anthropic":
        for level, budget in _ANTHROPIC_LEVELS:
            if profile.max_tokens is None or budget * 2 <= profile.max_tokens:
                return ModelSettings(thinking=level, thinking_summary=True)
    return ModelSettings()


def summary_refused(exc: Exception) -> bool:
    """Whether OpenAI refused to give reasoning summaries (a 400 about verifying the organization).

    Any other failure (a bad key, a rate limit, a server error, any other 400) is not this.
    """
    if not isinstance(exc, ModelHTTPError) or exc.status_code != 400:
        return False
    text = f"{exc.message} {exc.body or ''}".lower()
    return "reasoning" in text and ("summar" in text or "verif" in text)


def model_settings(profile: ModelProfile) -> ModelSettings | None:
    """Return the sampling limits and thinking request a profile asks for, or None when none."""
    settings = ModelSettings()
    if profile.temperature is not None:
        settings["temperature"] = profile.temperature
    if profile.max_tokens is not None:
        settings["max_tokens"] = profile.max_tokens
    settings.update(_thinking_settings(profile))
    return settings or None


def resolve_model(profile: ModelProfile, env: Mapping[str, str] | None = None) -> Model:
    """Build the pydantic-ai model for a profile, or raise MODEL_UNAVAILABLE without a key."""
    key = find_api_key(profile.provider, env)
    if key is None and (profile.base_url is not None or profile.provider in KEYLESS):
        key = LOCAL_PLACEHOLDER_KEY
    if key is None:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"no API key for provider '{profile.provider}': add it in Settings, or run "
            f"`studiolo set-key {profile.provider}` (OS keychain)",
        )
    if profile.provider == "anthropic":
        from pydantic_ai.models.anthropic import AnthropicModel
        from pydantic_ai.providers.anthropic import AnthropicProvider

        return AnthropicModel(
            profile.model, provider=AnthropicProvider(api_key=key, base_url=profile.base_url)
        )
    if profile.provider == "google":
        from pydantic_ai.models.google import GoogleModel
        from pydantic_ai.providers.google import GoogleProvider

        return GoogleModel(profile.model, provider=GoogleProvider(api_key=key))
    from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel
    from pydantic_ai.providers.openai import OpenAIProvider

    base_url = profile.base_url
    if profile.provider == "ollama" and base_url is None:
        base_url = OLLAMA_DEFAULT_URL
    openai = OpenAIProvider(api_key=key, base_url=base_url)
    # OpenAI itself speaks /responses (reasoning summaries); Ollama and custom addresses may not.
    if profile.provider == "openai" and base_url is None:
        # The summary is a model-level setting (not a run setting, which would override the
        # fallback's): OpenAI answers 400 to a summary request from an unverified organization,
        # and only that refusal retries the same request without the summary.
        return FallbackModel(
            OpenAIResponsesModel(
                profile.model, provider=openai, settings=ModelSettings(thinking_summary=True)
            ),
            OpenAIResponsesModel(profile.model, provider=openai),
            fallback_on=summary_refused,
        )
    return OpenAIChatModel(profile.model, provider=openai)
