"""Model Profile actions for Settings (ui + cli only; an agent never edits its own model)."""

import logging
import time
from typing import cast

from pydantic_ai import Agent
from pydantic_ai.exceptions import ModelHTTPError, UserError

from studiolo.agents import profile_store
from studiolo.agents.model_catalog import (
    catalog_failure,
    fetch_models,
    key_was_rejected,
    needs_key_first,
)
from studiolo.agents.profiles import (
    PROVIDERS,
    ModelProfile,
    can_turn_thinking_off,
    clear_api_key,
    find_api_key,
    forget_refusals_for,
    model_settings,
    store_api_key,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.profiles import (
    DEFAULT_PROFILES,
    ProfileDeleteOutput,
    ProfileKeyClearInput,
    ProfileKeyInput,
    ProfileKeyOutput,
    ProfileModelsInput,
    ProfileModelsOutput,
    ProfileNameInput,
    ProfileSaveInput,
    ProfilesListInput,
    ProfilesListOutput,
    ProfileTestOutput,
    ProfileView,
    Provider,
)
from studiolo.kernel import ActionContext, ActionRegistry

log = logging.getLogger(__name__)
HUMAN = frozenset({Surface.UI, Surface.CLI})
TEST_PROMPT = "Reply with the single word: ok"
TEST_TIMEOUT_SECONDS = 30.0


def _last_failure(exc: Exception) -> Exception:
    """Unwrap exception groups (nested ones too) down to the last single failure."""
    current: BaseException = exc
    while isinstance(current, BaseExceptionGroup):
        inner = cast("tuple[BaseException, ...]", current.exceptions)  # pyright: ignore[reportUnknownMemberType]
        if not inner:
            break
        current = inner[-1]
    return current if isinstance(current, Exception) else exc


def plain_failure(exc: Exception, secrets: tuple[str, ...] = ()) -> str:
    """Say what went wrong in plain words, with any key scrubbed out of the text.

    A group of failures (a retried request that failed again) is described by its last one: the
    plain request that ran after the first was refused, which is the error the owner can act on.
    """
    exc = _last_failure(exc)
    if isinstance(exc, ModelHTTPError):
        status = exc.status_code
        if status in (401, 403):
            text = "The provider rejected the key. Check that it is correct and still active."
        elif status == 404:
            text = "The provider does not know this model id. Check the spelling."
        elif status == 429:
            text = "The provider says you are over your rate limit or quota."
        else:
            text = f"The provider answered with an error (HTTP {status})."
    elif isinstance(exc, AppError):
        text = exc.message
    elif isinstance(exc, UserError):
        text = "The profile is not complete enough to call the provider."
    elif isinstance(exc, TimeoutError):
        text = "The provider took too long to answer."
    elif "connect" in type(exc).__name__.lower() or "connect" in str(exc).lower():
        text = "Could not reach the provider. Check the address and your connection."
    else:
        text = f"The model call failed ({type(exc).__name__})."
    for secret in secrets:
        if secret:
            text = text.replace(secret, "[key hidden]")
    return text


def register_profile_actions(registry: ActionRegistry) -> None:
    """Register profile CRUD, keychain and the connection test."""

    @registry.action(
        name="profiles.list", input=ProfilesListInput, output=ProfilesListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_list(ctx: ActionContext, _: ProfilesListInput) -> ProfilesListOutput:
        """List model profiles and which providers have a stored key (the key is never returned)."""
        keys: dict[Provider, bool] = {}
        for provider in PROVIDERS:
            keys[provider] = find_api_key(provider) is not None
        return ProfilesListOutput(profiles=profile_store.list_views(ctx.session), keys=keys)

    @registry.action(
        name="profiles.save", input=ProfileSaveInput, output=ProfileView,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_save(ctx: ActionContext, data: ProfileSaveInput) -> ProfileView:
        """Create or replace a model profile."""
        draft = ModelProfile(
            data.name, data.provider, data.model, data.base_url, thinking=data.thinking
        )
        if data.thinking == "off" and not can_turn_thinking_off(draft):
            raise AppError(
                ErrorCode.INVALID_INPUT,
                f"'{data.model}' cannot turn thinking off; choose a level or leave the provider "
                "default",
            )
        profile_store.save_profile(ctx.session, data)
        forget_refusals_for(name=data.name)
        ctx.emit("profile.saved", {"name": data.name})
        found = profile_store.resolve_profile(ctx.session, data.name)
        assert found is not None  # just saved
        return profile_store.view_of(data.name, *found)

    @registry.action(
        name="profiles.delete", input=ProfileNameInput, output=ProfileDeleteOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_delete(ctx: ActionContext, data: ProfileNameInput) -> ProfileDeleteOutput:
        """Remove a saved profile. The three default names stay listed, unconfigured."""
        profile_store.delete_profile(ctx.session, data.name)
        forget_refusals_for(name=data.name)
        ctx.emit("profile.deleted", {"name": data.name, "default": data.name in DEFAULT_PROFILES})
        return ProfileDeleteOutput(name=data.name)

    @registry.action(
        name="profiles.key.set", input=ProfileKeyInput, output=ProfileKeyOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_key_set(ctx: ActionContext, data: ProfileKeyInput) -> ProfileKeyOutput:
        """Store a provider key in the OS keychain. It is never written to the database."""
        store_api_key(data.provider, data.key.strip())
        forget_refusals_for(provider=data.provider)
        ctx.emit("profile.key_changed", {"provider": data.provider})
        return ProfileKeyOutput(provider=data.provider, key_set=True)

    @registry.action(
        name="profiles.key.clear", input=ProfileKeyClearInput, output=ProfileKeyOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_key_clear(ctx: ActionContext, data: ProfileKeyClearInput) -> ProfileKeyOutput:
        """Remove a provider key from the OS keychain."""
        clear_api_key(data.provider)
        forget_refusals_for(provider=data.provider)
        ctx.emit("profile.key_changed", {"provider": data.provider})
        return ProfileKeyOutput(
            provider=data.provider, key_set=find_api_key(data.provider) is not None
        )

    @registry.action(
        name="profiles.models.list", input=ProfileModelsInput, output=ProfileModelsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_models_list(ctx: ActionContext, data: ProfileModelsInput) -> ProfileModelsOutput:
        """List the models a provider offers, with a typed key or the saved one (never stored).

        The saved key goes only to an address the owner has saved: trying out a new one must not
        hand it over before they press Save.
        """
        saved = find_api_key(data.provider)
        key_set = saved is not None
        key = (data.key or "").strip() or None
        withheld = False
        if key is None and saved is not None:
            with ctx.kernel.uow(write=False) as uow:
                withheld = not profile_store.is_saved_address(
                    uow.session, data.provider, data.base_url
                )
            key = None if withheld else saved
        if needs_key_first(data.provider, key, data.base_url):
            return ProfileModelsOutput(models=[], key_set=key_set)
        fetch = ctx.kernel.model_catalog or fetch_models
        try:
            models = fetch(data.provider, key, data.base_url)
        except Exception as exc:  # any provider failure becomes a sentence, never a stack trace
            rejected = key_was_rejected(data.provider, exc)
            message = catalog_failure(data.provider, exc)
            if rejected and withheld:
                message = "Paste the key to use with this address."
            return ProfileModelsOutput(
                models=[],
                key_set=key_set,
                message=message,
                key_rejected=rejected and not withheld,
            )
        return ProfileModelsOutput(models=models, key_set=key_set)

    @registry.action(
        name="profiles.test", input=ProfileNameInput, output=ProfileTestOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def profiles_test(ctx: ActionContext, data: ProfileNameInput) -> ProfileTestOutput:
        """Make one cheap call to the profile's model and say in plain words how it went."""
        found = profile_store.resolve_profile(ctx.session, data.name)
        secret = "" if found is None else (find_api_key(found[0].provider) or "")
        started = time.monotonic()
        try:
            # No thinking ask at all: the answer is one word inside a 16-token cap.
            model = profile_store.build_model(ctx.kernel, data.name, apply_thinking=False)
            settings = model_settings(found[0]) if found else None
            agent: Agent[None, str] = Agent(model, output_type=str)
            agent.run_sync(
                TEST_PROMPT,
                model_settings={
                    **(settings or {}),
                    "max_tokens": 16,
                    "timeout": TEST_TIMEOUT_SECONDS,
                },
            )
        except Exception as exc:  # any provider failure becomes a sentence, never a stack trace
            log.info("profile test for %s failed: %s", data.name, type(exc).__name__)
            return ProfileTestOutput(ok=False, message=plain_failure(exc, (secret,)))
        elapsed = int((time.monotonic() - started) * 1000)
        return ProfileTestOutput(ok=True, message="The model answered.", latency_ms=elapsed)
