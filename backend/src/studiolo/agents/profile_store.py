"""Model Profiles in the app database, and the one place that turns a profile name into a model.

Resolution is database, then environment, then nothing (ADR 0003). Keys are never stored here.
"""

from typing import cast

from pydantic_ai.models import Model
from pydantic_ai.settings import ModelSettings
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import model_prices
from studiolo.agents.model_catalog import reads_images
from studiolo.agents.profiles import (
    KEYLESS,
    ModelProfile,
    can_turn_thinking_off,
    env_profile,
    find_api_key,
    model_settings,
    resolve_model,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.profiles import (
    DEFAULT_PROFILES,
    ProfileSaveInput,
    ProfileView,
    ThinkingLevel,
)
from studiolo.kernel import Kernel
from studiolo.storage.sqlutil import execute_dml

_COLUMNS = (
    "name, provider, model, base_url, temperature, max_tokens, can_read_images, thinking, "
    "input_price_per_mtok, cached_input_price_per_mtok, output_price_per_mtok, window_size"
)


def _row_profile(row: tuple[object, ...]) -> ModelProfile:
    return ModelProfile(
        name=str(row[0]),
        provider=str(row[1]),
        model=str(row[2]),
        base_url=None if row[3] is None else str(row[3]),
        temperature=None if row[4] is None else float(str(row[4])),
        max_tokens=None if row[5] is None else int(str(row[5])),
        can_read_images=None if row[6] is None else bool(row[6]),
        thinking=None if row[7] is None else cast("ThinkingLevel", str(row[7])),
        input_price_per_mtok=None if row[8] is None else float(str(row[8])),
        cached_input_price_per_mtok=None if row[9] is None else float(str(row[9])),
        output_price_per_mtok=None if row[10] is None else float(str(row[10])),
        window_size=None if row[11] is None else int(str(row[11])),
    )


def db_profiles(session: Session) -> dict[str, ModelProfile]:
    """Every profile the owner saved, by name."""
    rows = session.execute(text(f"SELECT {_COLUMNS} FROM model_profiles ORDER BY name")).all()
    return {str(r[0]): _row_profile(tuple(r)) for r in rows}


def save_profile(session: Session, data: ProfileSaveInput) -> None:
    """Create or replace one profile.

    The owner's "can read images" belongs to one model: unless this save names it, it is kept only
    while provider and model stay the same.
    """
    # On the right of SET, SQLite reads the old row: `provider` and `model` are the saved ones.
    session.execute(
        text(
            f"INSERT INTO model_profiles ({_COLUMNS}, updated) VALUES "
            "(:n, :p, :m, :u, :t, :x, :i, :th, :ip, :cp, :op, :ws, :c) "
            "ON CONFLICT(name) DO UPDATE SET "
            "provider = :p, model = :m, base_url = :u, temperature = :t, max_tokens = :x, "
            "thinking = :th, input_price_per_mtok = :ip, "
            "cached_input_price_per_mtok = :cp, output_price_per_mtok = :op, "
            "window_size = :ws, updated = :c, "
            "can_read_images = CASE WHEN :named THEN :i "
            "WHEN provider = :p AND model = :m THEN can_read_images END"
        ),
        {"n": data.name, "p": data.provider, "m": data.model, "u": data.base_url,
         "t": data.temperature, "x": data.max_tokens, "c": utc_now_iso(),
         "i": data.can_read_images, "named": "can_read_images" in data.model_fields_set,
         "th": data.thinking,
         "ip": data.input_price_per_mtok, "cp": data.cached_input_price_per_mtok,
         "op": data.output_price_per_mtok, "ws": data.window_size},
    )  # fmt: skip
    model_prices.install_prices(db_profiles(session).values())


def delete_profile(session: Session, name: str) -> None:
    """Remove a saved profile; a missing one is a NOT_FOUND."""
    gone = execute_dml(session, "DELETE FROM model_profiles WHERE name = :n", {"n": name})
    if gone.rowcount != 1:
        raise AppError(ErrorCode.NOT_FOUND, f"no saved model profile named '{name}'")
    model_prices.install_prices(db_profiles(session).values())


def resolve_profile(session: Session, name: str) -> tuple[ModelProfile, str] | None:
    """Return the active definition of `name` and where it came from, or None."""
    saved = db_profiles(session).get(name)
    if saved is not None:
        return saved, "database"
    from_env = env_profile(name)
    return (from_env, "environment") if from_env is not None else None


def view_of(name: str, profile: ModelProfile | None, source: str) -> ProfileView:
    """Return the UI shape of a profile: whether a key exists, never the key."""
    if profile is None:
        return ProfileView(name=name)
    keyless = profile.provider in KEYLESS
    has_key = find_api_key(profile.provider) is not None
    return ProfileView.model_validate(
        {
            "name": name,
            "provider": profile.provider,
            "model": profile.model,
            "base_url": profile.base_url,
            "temperature": profile.temperature,
            "max_tokens": profile.max_tokens,
            "input_price_per_mtok": profile.input_price_per_mtok,
            "cached_input_price_per_mtok": profile.cached_input_price_per_mtok,
            "output_price_per_mtok": profile.output_price_per_mtok,
            "window_size": profile.window_size,
            "thinking": profile.thinking,
            "can_turn_thinking_off": can_turn_thinking_off(profile),
            "can_read_images": reads_images(profile),
            "can_read_images_set": profile.can_read_images,
            "source": source,
            "key_set": has_key,
            "needs_key": not keyless and profile.base_url is None,
            "usable": keyless or has_key or profile.base_url is not None,
        }
    )


def list_views(session: Session) -> list[ProfileView]:
    """List the three default profiles first (set up or not), then the owner's own."""
    saved = db_profiles(session)
    names = [*DEFAULT_PROFILES, *(n for n in saved if n not in DEFAULT_PROFILES)]
    views: list[ProfileView] = []
    for name in names:
        found = resolve_profile(session, name)
        views.append(view_of(name, *(found if found else (None, "none"))))
    return views


def is_saved_address(session: Session, provider: str, base_url: str | None) -> bool:
    """Whether the owner already sends this provider's key here (None is its own address)."""
    return base_url is None or any(
        v.provider == provider and v.base_url == base_url for v in list_views(session)
    )


def current_profile(kernel: Kernel, name: str) -> ModelProfile | None:
    """Return the active definition of `name` now, or None."""
    with kernel.uow(write=False) as uow:
        found = resolve_profile(uow.session, name)
    return None if found is None else found[0]


def settings_for(kernel: Kernel, name: str) -> ModelSettings | None:
    """Return the sampling limits the profile asks for (None with an injected resolver)."""
    if kernel.model_resolver is not None:
        return None
    with kernel.uow(write=False) as uow:
        found = resolve_profile(uow.session, name)
    return None if found is None else model_settings(found[0])


def build_model(
    kernel: Kernel, name: str, *, thinking: bool = False, apply_thinking: bool = True
) -> Model:
    """Build the model a profile names, or raise MODEL_UNAVAILABLE in plain words.

    The profile's thinking level goes on every real run. `thinking` asks the provider to share
    its thinking; only chat, which shows it, sets it. `apply_thinking=False` sends no thinking
    ask at all; only the one-word connection test sets it.

    An injected `kernel.model_resolver` (tests, the e2e server) takes precedence over the real one.
    """
    if kernel.model_resolver is not None:
        return kernel.model_resolver(name)
    with kernel.uow(write=False) as uow:
        found = resolve_profile(uow.session, name)
        model_prices.install_prices(db_profiles(uow.session).values())
    if found is None:
        raise AppError(
            ErrorCode.MODEL_UNAVAILABLE,
            f"the '{name}' model profile is not set up yet: choose a model in Settings",
        )
    return resolve_model(found[0], thinking=thinking, apply_thinking=apply_thinking)
