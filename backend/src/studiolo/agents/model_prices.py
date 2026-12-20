"""The owner's own model prices, added to the data pydantic-ai reads from genai-prices.

`genai_prices.data_snapshot.set_custom_snapshot` replaces the whole price data for the process, so
this module always starts from the shipped providers and adds the owner's prices on top:

- a profile at a custom address becomes a provider matched on that exact address (`api_pattern`),
  listing only the model ids priced at that address, so two addresses serving one model id keep
  two prices, and a profile's price never applies to another address;
- a profile at a provider's own address adds a model only when the shipped data does not already
  know it, so a known model keeps its shipped price there.

Profiles with the same address and model share one price. Ollama and loopback addresses are left
out, because they are always local and never charged. Studiolo never multiplies tokens by a price
itself: pydantic-ai asks genai-prices and stores `RunUsage.cost`.
"""

import hashlib
import re
from collections.abc import Iterable
from dataclasses import replace
from decimal import Decimal

from genai_prices.data_snapshot import DataSnapshot, set_custom_snapshot
from genai_prices.types import ClauseEquals, ModelInfo, ModelPrice, Provider

from studiolo.agents.profiles import ModelProfile, is_local_profile, uses_shipped_price
from studiolo.contracts.profiles import normalize_base_url

OWN_ID_PREFIX = "studiolo-own-"


def has_own_price(profile: ModelProfile | None) -> bool:
    """Whether the owner typed a complete price (input and output) on this profile."""
    return (
        profile is not None
        and profile.input_price_per_mtok is not None
        and profile.output_price_per_mtok is not None
    )


def charges_by_own_price(profile: ModelProfile | None) -> bool:
    """Whether a run on this profile may store a cost from the owner's price.

    The price needs somewhere to apply: a custom address, or a hosted provider's own address.
    Local profiles (Ollama or loopback) are never charged, even with an own price.
    """
    if not has_own_price(profile):
        return False
    assert profile is not None
    if is_local_profile(profile):
        return False
    return profile.base_url is not None or uses_shipped_price(profile)


def _decimal(value: float) -> Decimal:
    return Decimal(str(value))


def _model_info(profile: ModelProfile) -> ModelInfo:
    cached = profile.cached_input_price_per_mtok
    return ModelInfo(
        id=profile.model,
        name=profile.model,
        match=ClauseEquals(equals=profile.model),
        context_window=profile.window_size,
        prices=ModelPrice(
            input_mtok=_decimal(profile.input_price_per_mtok or 0),
            output_mtok=_decimal(profile.output_price_per_mtok or 0),
            cache_read_mtok=None if cached is None else _decimal(cached),
        ),
    )


def _address_pattern(address: str) -> str:
    """Match the normalized address, with or without the trailing slash HTTP clients add."""
    return rf"^{re.escape(normalize_base_url(address))}/?$"


def _provider_id(address: str) -> str:
    return OWN_ID_PREFIX + hashlib.sha1(address.encode()).hexdigest()[:12]


def _custom_providers(shipped: list[Provider], profiles: Iterable[ModelProfile]) -> list[Provider]:
    """Build the provider list with the owner's prices added and shipped prices respected."""
    custom: dict[str, dict[str, ModelInfo]] = {}
    own_address: dict[str, dict[str, ModelInfo]] = {}
    for profile in sorted((p for p in profiles if charges_by_own_price(p)), key=lambda p: p.name):
        key = profile.model.lower()
        if profile.base_url is not None:
            address = normalize_base_url(profile.base_url)
            custom.setdefault(address, {}).setdefault(key, _model_info(profile))
        elif uses_shipped_price(profile):
            own_address.setdefault(profile.provider, {}).setdefault(key, _model_info(profile))

    # Custom addresses go first so they win over a broad shipped pattern if one matches.
    providers: list[Provider] = [
        Provider(
            id=_provider_id(address),
            name=address,
            api_pattern=_address_pattern(address),
            models=list(models.values()),
        )
        for address, models in custom.items()
    ]
    for provider in shipped:
        added = own_address.get(provider.id)
        if not added:
            providers.append(provider)
            continue
        known = list(provider.models)
        for model in added.values():
            if provider.find_model(model.id) is None:
                known.append(model)
        providers.append(replace(provider, models=known))
    return providers


def install_prices(profiles: Iterable[ModelProfile]) -> None:
    """Replace the process price snapshot with shipped data plus these profiles' own prices.

    With no relevant own price the bundled snapshot is restored, so nothing leaks between saves.
    """
    from genai_prices.data import providers as shipped

    saved = list(profiles)
    if not any(charges_by_own_price(p) for p in saved):
        set_custom_snapshot(None)
        return
    providers = _custom_providers(shipped, saved)
    if len(providers) == len(shipped) and all(
        before == after for before, after in zip(shipped, providers, strict=True)
    ):
        set_custom_snapshot(None)
        return
    set_custom_snapshot(DataSnapshot(providers=providers, from_auto_update=False))


def forget_prices() -> None:
    """Restore the shipped price data (tests, and when no profile has an own price)."""
    set_custom_snapshot(None)
