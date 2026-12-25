"""Model Profiles: agents bind to a profile name (`fast`), never to a raw model id (ADR 0003).

A profile names a provider, a model and optional sampling limits. The owner edits profiles in
Settings; they live in the app database (`profile_store`). The environment
(`STUDIOLO_<PROFILE>_PROVIDER`, `_MODEL`, optional `_BASE_URL`) stays as an override for CI and
tests. Resolution order is database, then environment, then nothing.

The API key never lives in the repo, the database or the vault: it is read from the OS keychain
through `keyring`, with the environment as the fallback.
"""

import ipaddress
import logging
import os
import re
from collections.abc import AsyncGenerator, Callable, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, cast
from urllib.parse import urlsplit

import keyring
from genai_prices.data_snapshot import get_snapshot
from keyring.errors import KeyringError, PasswordDeleteError
from pydantic_ai import RunContext
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.models import Model, ModelRequestParameters, StreamedResponse
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings, ThinkingEffort

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.profiles import ThinkingLevel

if TYPE_CHECKING:
    from pydantic_ai.profiles import ModelProfile as ProviderProfile
    from pydantic_ai.profiles.google import GoogleModelProfile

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
UNKNOWN_CONTEXT_WINDOW = 8192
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
    # The owner's "how much to think"; None uses the provider's default ask.
    thinking: ThinkingLevel | None = None
    # The owner's answer to "can this model read images?"; None means they have not said.
    can_read_images: bool | None = None
    # The owner's own price in US dollars per million tokens; None uses shipped prices.
    input_price_per_mtok: float | None = None
    cached_input_price_per_mtok: float | None = None
    output_price_per_mtok: float | None = None
    # The owner's context window size in tokens, replacing the unknown default and shipped data.
    window_size: int | None = None


def is_loopback_url(url: str) -> bool:
    """Whether `url` points at this computer (`localhost`, `127.0.0.0/8`, or `::1`)."""
    host = (urlsplit(url).hostname or "").lower().rstrip(".")
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def is_local_profile(profile: ModelProfile | None) -> bool:
    """Whether `profile` runs on Ollama or on a loopback address on this computer."""
    if profile is None:
        return False
    return profile.provider == "ollama" or (
        profile.base_url is not None and is_loopback_url(profile.base_url)
    )


def uses_shipped_price(profile: ModelProfile | None) -> bool:
    """Whether `genai-prices` shipped data applies to `profile`.

    A custom address, Ollama, or an OpenAI-compatible server may serve any model under any name,
    so a shipped price or context window is never used for them.
    """
    return (
        profile is not None
        and not profile.base_url
        and profile.provider not in {"ollama", "openai_compatible"}
    )


def context_window(profile: ModelProfile | None) -> int:
    """Start at the default when no bundled context is available for this profile."""
    return known_context_window(profile) or UNKNOWN_CONTEXT_WINDOW


def known_context_window(profile: ModelProfile | None) -> int | None:
    """Use the owner's window size, else bundled data only at a provider's own address."""
    if profile is None:
        return None
    if profile.window_size is not None:
        return profile.window_size
    if not uses_shipped_price(profile):
        return None
    try:
        _, model = get_snapshot().find_provider_model(profile.model, None, profile.provider, None)
    except LookupError:
        return None
    return model.context_window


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
_ANTHROPIC_DEFAULT_LEVELS: tuple[tuple[ThinkingEffort, int], ...] = (
    ("medium", 10_000),
    ("low", 2_048),
)
_ANTHROPIC_BUDGETS: tuple[tuple[ThinkingEffort, int], ...] = (
    ("high", 16_384),
    ("medium", 10_000),
    ("low", 2_048),
    ("minimal", 1_024),
)
# Below this `max_tokens` an Anthropic or level-based Google model is not asked for a level:
# thinking counts against the cap (the budget on older models, an unbounded share on adaptive
# ones), and 4,096 is the smallest cap that still leaves the "low" budget of 2,048 and as much
# again for the answer. An owner who wants thinking on a small cap raises `max_tokens`.
ANTHROPIC_THINKING_FLOOR = 4_096
# The `thinking_budget` pydantic-ai sends a Gemini 2.5 model for each level, largest first (the map
# is local to `GoogleModel._translate_thinking`). `xhigh` and `max` send the `high` budget.
_GEMINI_BUDGETS: tuple[tuple[ThinkingEffort, int], ...] = (
    ("high", 24_576),
    ("medium", 8_192),
    ("low", 2_048),
    ("minimal", 128),
)
# Gemini 2.5 Flash-Lite takes no smaller budget than this.
_GEMINI_FLASH_LITE_MIN_BUDGET = 512


def _thinks_only_when_asked(model: str) -> bool:
    """Whether an OpenAI model can reason but does none until it is given an effort."""
    from pydantic_ai.profiles.openai import openai_model_profile

    known = openai_model_profile(model) or {}
    return bool(known.get("supports_thinking")) and not known.get("thinking_enabled_by_default")


def _can_take_an_effort(profile: ModelProfile) -> bool:
    """Whether asking this OpenAI profile to think would not undo one of the owner's limits."""
    # An effort makes OpenAI drop the temperature, and reasoning counts against the output cap.
    if profile.temperature is not None:
        return False
    if profile.max_tokens is not None and profile.max_tokens < ANTHROPIC_THINKING_FLOOR:
        return False
    return _thinks_only_when_asked(profile.model)


def _google_profile(model: str) -> "GoogleModelProfile":
    """Return what pydantic-ai knows about a Gemini model."""
    from pydantic_ai.profiles.google import google_model_profile

    return cast("GoogleModelProfile", google_model_profile(model) or {})


def can_turn_thinking_off(profile: ModelProfile) -> bool:
    """Whether this profile's provider and model can switch thinking off rather than lower it.

    Some models always think: pydantic-ai sends their lowest effort, level or budget for
    `thinking=False`, so offering "Off" would pretend. That covers every Google model that takes
    a thinking level rather than a budget. Custom addresses are left alone because no thinking
    ask is sent to them.
    """
    if profile.base_url is not None or profile.provider not in ("anthropic", "google", "openai"):
        return True
    if profile.provider == "anthropic":
        from pydantic_ai.profiles.anthropic import anthropic_model_profile

        known = anthropic_model_profile(profile.model) or {}
        return not known.get("thinking_always_enabled", False)
    if profile.provider == "google":
        known = _google_profile(profile.model)
        # Gemini API reroutes this model to one that cannot turn thinking off.
        always = bool(known.get("thinking_always_enabled")) or profile.model == "gemini-2.5-flash"
        return not (always or known.get("google_supports_thinking_level", True))
    from pydantic_ai.profiles.openai import openai_model_profile

    known = openai_model_profile(profile.model) or {}
    return not known.get("thinking_always_enabled", False)


def _anthropic_level(profile: ModelProfile) -> ThinkingEffort | None:
    """Return the highest Anthropic thinking level that fits under `max_tokens`, or None.

    Adaptive models send no budget, so the owner's level always applies. Older models send a
    budget that counts toward `max_tokens`; one that does not leave at least as much again for
    the answer is lowered, never sent to be refused.
    """
    from pydantic_ai.profiles.anthropic import (
        ANTHROPIC_THINKING_BUDGET_MAP,
        anthropic_model_profile,
    )

    requested = cast("ThinkingEffort", profile.thinking)
    known = anthropic_model_profile(profile.model) or {}
    if known.get("anthropic_supports_adaptive_thinking", False):
        return requested
    if profile.max_tokens is None:
        return requested
    ceiling = ANTHROPIC_THINKING_BUDGET_MAP[requested]
    if ceiling * 2 <= profile.max_tokens:
        return requested
    for level, budget in _ANTHROPIC_BUDGETS:
        if budget < ceiling and budget * 2 <= profile.max_tokens:
            return level
    return None


def _google_level(profile: ModelProfile) -> ThinkingEffort | None:
    """Return the highest Gemini thinking level that fits under `max_tokens`, or None.

    A level-based model keeps the owner's level, except under the small-cap floor. A budget-based
    one sends a budget that counts toward `max_tokens`, so the level is lowered until the answer
    keeps at least as much room. Under the floor only a model that thinks when nothing is sent
    gets a budget; asking any other would add thinking the cap has no room for.
    """
    requested = cast("ThinkingEffort", profile.thinking)
    cap = profile.max_tokens
    if _google_profile(profile.model).get("google_supports_thinking_level", True):
        return requested if cap is None or cap >= ANTHROPIC_THINKING_FLOOR else None
    budgets = dict(_GEMINI_BUDGETS)
    if profile.model == "gemini-2.5-flash-lite":
        budgets["minimal"] = _GEMINI_FLASH_LITE_MIN_BUDGET
    elif "flash-lite" in profile.model:
        # pydantic-ai raises "minimal" to Flash-Lite's minimum for the exact name above only.
        del budgets["minimal"]
        if requested == "minimal":
            requested = "low"
    if cap is None:
        return requested
    # The provider routes gemini-2.5-flash to a model that only thinks when asked.
    served = "gemini-3.5-flash-lite" if profile.model == "gemini-2.5-flash" else profile.model
    thinks_unasked = _google_profile(served).get("thinking_enabled_by_default", False)
    if cap < ANTHROPIC_THINKING_FLOOR and not thinks_unasked:
        return None
    ceiling = budgets.get(requested, budgets["high"])
    if ceiling * 2 <= cap:
        return requested
    for level, budget in budgets.items():
        if budget < ceiling and budget * 2 <= cap:
            return level
    return None


def thinking_request(profile: ModelProfile, *, summary: bool = True) -> ModelSettings:
    """Return the thinking setting for a profile's real runs, and nothing where it cannot.

    The owner's chosen level is sent on every run, lowered where its budget would not fit under
    `max_tokens`. `summary` asks the provider to share its
    thinking (chat shows it); tools that never show thinking pass `False`. A model that cannot
    turn thinking off gets its explicit off setting where pydantic-ai has one, and saving "off"
    for a model that only lowers its thinking is refused (see `can_turn_thinking_off`).
    pydantic-ai drops these for a model that cannot think, so a non-reasoning model is safe. Some
    OpenAI models can think but do not unless given an effort; only chat asks those for a low
    one when the profile sets no level. An owner-chosen address (`base_url`, Ollama,
    OpenAI-compatible servers) may be any server, so nothing is sent there. A provider that
    refuses the request is retried without it (see `_ask_then_plain`).
    """
    if profile.base_url is not None:
        return ModelSettings()
    if profile.thinking == "off":
        return ModelSettings(thinking=False)
    small_cap = profile.max_tokens is not None and profile.max_tokens < ANTHROPIC_THINKING_FLOOR
    if profile.thinking is not None:
        if profile.provider == "anthropic":
            level = _anthropic_level(profile)
            if level is None:
                return ModelSettings()
            return ModelSettings(thinking=level, thinking_summary=summary)
        if profile.provider == "openai":
            return ModelSettings(thinking=profile.thinking, thinking_summary=summary)
        if profile.provider == "google":
            level = _google_level(profile)
            if level is None:
                return ModelSettings()
            return ModelSettings(thinking=level, thinking_summary=summary)
        return ModelSettings()
    if not summary:
        return ModelSettings()
    if profile.provider == "openai" and _can_take_an_effort(profile):
        return ModelSettings(thinking="low", thinking_summary=True)
    if profile.provider in ("google", "openai"):
        return ModelSettings(thinking_summary=True)
    if profile.provider == "anthropic":
        if small_cap:
            return ModelSettings()
        for level, budget in _ANTHROPIC_DEFAULT_LEVELS:
            if profile.max_tokens is None or budget * 2 <= profile.max_tokens:
                return ModelSettings(thinking=level, thinking_summary=True)
    return ModelSettings()


def _refusal_text(exc: Exception) -> str | None:
    """Return the lower-cased text of a provider's 400 answer, or None for any other failure."""
    if not isinstance(exc, ModelHTTPError) or exc.status_code != 400:
        return None
    return f"{exc.message} {exc.body or ''}".lower()


def summary_refused(exc: Exception) -> bool:
    """Whether OpenAI refused the thinking request: the summary (unverified organisation) or effort.

    Any other failure (a bad key, a rate limit, a server error, any other 400) is not this.
    """
    text = _refusal_text(exc)
    if text is None or "reasoning" not in text:
        return False
    return any(word in text for word in ("summar", "verif", "effort"))


def thinking_refused(exc: Exception) -> bool:
    """Whether Anthropic or Google refused a request because of its thinking settings.

    Only a 400 whose text names thinking counts: a model that cannot think, or a budget it will not
    take. A bad key, a rate limit, a server error and any other 400 are not this. A reply about a
    replayed thinking block bound to another conversation is left to pydantic-ai, which resends
    that request itself.
    """
    text = _refusal_text(exc)
    return (
        text is not None and "thinking" in text and "bound to a different conversation" not in text
    )


def model_settings(profile: ModelProfile) -> ModelSettings | None:
    """Return the sampling limits a profile asks for, or None when it sets none.

    Thinking is not here: it belongs to the model (`resolve_model`), so that a refusal can retry
    the same request without it. Run settings would override the model's.
    """
    settings = ModelSettings()
    if profile.temperature is not None:
        settings["temperature"] = profile.temperature
    if profile.max_tokens is not None:
        settings["max_tokens"] = profile.max_tokens
    return settings or None


# Profiles whose provider refused a thinking or summary request, keyed by (profile name, provider,
# model). Kept for the life of the process only: a restart asks again, in case the owner has since
# changed the account or the model. Adding to and reading a set are atomic, so no lock is needed.
_refused_asks: set[tuple[str, str, str]] = set()


def forget_refusals() -> None:
    """Ask for thinking again on every profile (tests, and what a restart does)."""
    _refused_asks.clear()


def forget_refusals_for(*, name: str | None = None, provider: str | None = None) -> None:
    """Ask for thinking again on every profile with this name, or on this provider.

    Called when the owner edits or deletes a profile, or sets or clears a provider's key: the
    account or the model may have changed, so an earlier refusal no longer holds.
    """
    for key in [k for k in _refused_asks if k[0] == name or k[1] == provider]:
        _refused_asks.discard(key)


class _RemembersOnAnswer(WrapperModel):
    """The plain model: when it answers, the request before it was refused for asking.

    FallbackModel only reaches this model after `fallback_on` named a refusal, and both models
    report the same `model_name`, so the response cannot say which one answered. A stream counts
    as answered once the provider accepted it.
    """

    def __init__(self, wrapped: Model, on_answer: Callable[[], None]) -> None:
        super().__init__(wrapped)
        self._on_answer = on_answer

    async def request(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
    ) -> ModelResponse:
        response = await super().request(messages, model_settings, model_request_parameters)
        self._on_answer()
        return response

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        async with super().request_stream(
            messages, model_settings, model_request_parameters, run_context
        ) as stream:
            self._on_answer()
            yield stream


def _ask_then_plain(
    build: Callable[[ModelSettings], Model],
    base: ModelSettings,
    asks: ModelSettings,
    refused: Callable[[Exception], bool],
    key: tuple[str, str, str],
) -> Model:
    """Return a model that asks for `asks`, and once without it when `refused` names the refusal.

    `base` goes on every request. Only a refusal `refused` names retries; every other failure
    surfaces after one request. With nothing to ask there is nothing to retry. Once the plain
    request has answered after a refusal, `key` is remembered and the plain model is used straight
    away, so later turns skip the failed round trip. A refusal whose plain retry fails too is not
    remembered: the first error was not about the ask.
    """
    if not asks or key in _refused_asks:
        return build(base)

    return FallbackModel(
        build({**base, **asks}),
        _RemembersOnAnswer(build(base), lambda: _refused_asks.add(key)),
        fallback_on=refused,
    )


def _without_native_tool_search(profile: "ProviderProfile") -> "ProviderProfile":
    """Keep hidden tools behind our own `search_tools` function, not OpenAI's `tool_search`.

    With the native one the model often called one read tool again and again and never answered.
    """
    tools = profile.get("supported_native_tools", frozenset())
    kept = frozenset(t for t in tools if t.__name__ != "ToolSearchTool")
    return {**profile, "supported_native_tools": kept}


def resolve_model(
    profile: ModelProfile,
    env: Mapping[str, str] | None = None,
    *,
    thinking: bool = False,
    apply_thinking: bool = True,
) -> Model:
    """Build the pydantic-ai model for a profile, or raise MODEL_UNAVAILABLE without a key.

    The profile's thinking level is sent on every real run (chat, capture, automations).
    `thinking` additionally asks the provider to share its thinking (chat shows it).
    `apply_thinking=False` sends no thinking ask at all, for the one-word connection test.
    """
    key = find_api_key(profile.provider, env)
    if key is None and (profile.base_url is not None or profile.provider in KEYLESS):
        key = LOCAL_PLACEHOLDER_KEY
    if key is None:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"no API key for provider '{profile.provider}': add it in Settings, or run "
            f"`studiolo set-key {profile.provider}` (OS keychain)",
        )
    asks = thinking_request(profile, summary=thinking) if apply_thinking else ModelSettings()
    refusal_key = (profile.name, profile.provider, profile.model)
    if profile.provider == "anthropic":
        from pydantic_ai.models.anthropic import AnthropicModel
        from pydantic_ai.providers.anthropic import AnthropicProvider

        anthropic = AnthropicProvider(api_key=key, base_url=profile.base_url)
        return _ask_then_plain(
            lambda s: AnthropicModel(profile.model, provider=anthropic, settings=s),
            ModelSettings(), asks, thinking_refused, refusal_key,
        )  # fmt: skip
    if profile.provider == "google":
        from pydantic_ai.models.google import GoogleModel
        from pydantic_ai.providers.google import GoogleProvider

        google = GoogleProvider(api_key=key)
        return _ask_then_plain(
            lambda s: GoogleModel(profile.model, provider=google, settings=s),
            ModelSettings(), asks, thinking_refused, refusal_key,
        )  # fmt: skip
    from pydantic_ai.models.openai import (
        OpenAIChatModel,
        OpenAIResponsesModel,
        OpenAIResponsesModelSettings,
    )
    from pydantic_ai.providers.openai import OpenAIProvider

    base_url = profile.base_url
    if profile.provider == "ollama" and base_url is None:
        base_url = OLLAMA_DEFAULT_URL
    openai = OpenAIProvider(api_key=key, base_url=base_url)
    if profile.provider == "ollama" and thinking:
        from studiolo.agents.ollama import NativeOllamaModel

        return NativeOllamaModel(
            profile.model, openai, context_window(profile),
            None if key == LOCAL_PLACEHOLDER_KEY else key,
        )  # fmt: skip
    # OpenAI itself speaks /responses (reasoning summaries).
    if profile.provider == "openai" and base_url is None:
        # Studiolo is local-first: the Responses API keeps what it is sent unless told not to.
        # The summary is a model-level setting (not a run setting, which would override the
        # fallback's): OpenAI answers 400 to a summary request from an unverified organization,
        # and only that refusal retries the same request without the summary.
        return _ask_then_plain(
            lambda s: OpenAIResponsesModel(
                profile.model, provider=openai, settings=s, profile=_without_native_tool_search
            ),
            OpenAIResponsesModelSettings(openai_store=False), asks, summary_refused, refusal_key,
        )  # fmt: skip
    return OpenAIChatModel(profile.model, provider=openai)
