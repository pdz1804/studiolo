"""Gemini thinking: when "Off" is offered, and what is asked under an output cap."""

from typing import Any, cast

import pytest
from pydantic_ai.models import ModelRequestParameters
from pydantic_ai.models.google import GoogleModel, GoogleModelSettings
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.settings import ThinkingEffort

from studiolo.agents.profiles import ModelProfile, can_turn_thinking_off, thinking_request
from studiolo.contracts.profiles import ThinkingLevel


def _gemini(
    model: str, thinking: ThinkingLevel | None, max_tokens: int | None = None
) -> ModelProfile:
    return ModelProfile("fast", "google", model, thinking=thinking, max_tokens=max_tokens)


def _sent(profile: ModelProfile) -> dict[str, Any]:
    """The `thinking_config` pydantic-ai builds for this profile (no request is made)."""
    model = GoogleModel(profile.model, provider=GoogleProvider(api_key="not-a-real-key"))
    settings = cast("GoogleModelSettings", thinking_request(profile))
    merged, parameters = model.prepare_request(settings, ModelRequestParameters())
    config = model._translate_thinking(  # pyright: ignore[reportPrivateUsage]
        cast("GoogleModelSettings", merged or {}), parameters
    )
    return dict(config or {})


@pytest.mark.parametrize(
    "model", ["gemini-3-flash-preview", "gemini-3.8-flash", "gemini-3.1-flash-lite"]
)
def test_off_is_not_offered_for_a_gemini_model_that_takes_a_thinking_level(model: str) -> None:
    assert can_turn_thinking_off(_gemini(model, "off")) is False


@pytest.mark.parametrize("model", ["gemini-2.5-flash-lite", "gemini-2.0-flash"])
def test_off_is_still_offered_where_it_really_stops_thinking(model: str) -> None:
    assert can_turn_thinking_off(_gemini(model, "off")) is True


def test_a_saved_off_profile_still_runs_with_the_lowest_level() -> None:
    profile = _gemini("gemini-3-flash-preview", "off", max_tokens=512)
    assert dict(thinking_request(profile)) == {"thinking": False}
    assert _sent(profile)["thinking_level"] == "MINIMAL"


@pytest.mark.parametrize(
    ("requested", "max_tokens", "expected"),
    [
        ("high", None, "high"),
        ("high", 49_152, "high"),
        ("high", 49_151, "medium"),
        ("max", 49_152, "max"),
        ("xhigh", 20_000, "medium"),
        ("high", 16_384, "medium"),
        ("medium", 16_384, "medium"),
        ("medium", 16_383, "low"),
        ("high", 4_096, "low"),
        ("medium", 4_096, "low"),
        ("low", 4_096, "low"),
    ],
)
def test_a_budget_level_steps_down_to_fit_the_output_cap(
    requested: ThinkingLevel, max_tokens: int | None, expected: ThinkingEffort
) -> None:
    profile = _gemini("gemini-2.5-flash", requested, max_tokens)
    assert thinking_request(profile).get("thinking") == expected
    if max_tokens is not None:  # checked against what the library really sends
        assert _sent(profile)["thinking_budget"] * 2 <= max_tokens


@pytest.mark.parametrize("max_tokens", [2_048, 256])
def test_a_model_that_thinks_unasked_keeps_a_budget_under_the_floor(max_tokens: int) -> None:
    profile = _gemini("gemini-2.5-pro", "high", max_tokens)
    assert thinking_request(profile).get("thinking") == "minimal"
    assert _sent(profile)["thinking_budget"] * 2 <= max_tokens


def test_nothing_is_asked_when_not_even_the_smallest_budget_fits() -> None:
    assert dict(thinking_request(_gemini("gemini-2.5-pro", "high", 255))) == {}


@pytest.mark.parametrize(
    "model",
    ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash-lite-preview-09-2025"],
)
@pytest.mark.parametrize("max_tokens", [1_024, 4_095])
def test_under_the_floor_a_model_that_only_thinks_when_asked_is_not_asked(
    model: str, max_tokens: int
) -> None:
    profile = _gemini(model, "high", max_tokens)
    assert dict(thinking_request(profile)) == {}
    assert _sent(profile) == {}


@pytest.mark.parametrize(
    "model", ["gemini-2.5-flash-lite", "gemini-2.5-flash-lite-preview-09-2025"]
)
@pytest.mark.parametrize(
    ("requested", "max_tokens"),
    [("minimal", None), ("minimal", 4_096), ("high", 4_096), ("high", None)],
)
def test_no_flash_lite_name_is_sent_less_than_its_minimum_budget(
    model: str, requested: ThinkingLevel, max_tokens: int | None
) -> None:
    budget = _sent(_gemini(model, requested, max_tokens))["thinking_budget"]
    assert budget >= 512
    assert max_tokens is None or budget * 2 <= max_tokens


def test_a_level_based_gemini_model_keeps_its_level() -> None:
    fits = _gemini("gemini-3-flash-preview", "high", 4_096)
    assert thinking_request(fits).get("thinking") == "high"
    assert dict(thinking_request(_gemini("gemini-3-flash-preview", "high", 4_095))) == {}
