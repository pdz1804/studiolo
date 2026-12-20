"""Own price and window size on a model profile, through pydantic-ai's own pricing."""

import asyncio
from decimal import Decimal

import pytest
from pydantic import ValidationError
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.usage import RequestUsage, RunUsage
from tests.lib_helpers import call, dump
from tests.test_ollama_native import ndjson, server, write

from studiolo.agents import model_prices, profile_store, run_store
from studiolo.agents.ollama import NativeOllamaModel
from studiolo.agents.profiles import (
    ModelProfile,
    context_window,
    known_context_window,
    resolve_model,
)
from studiolo.contracts.profiles import ProfileSaveInput
from studiolo.contracts.runs import RunRecord, RunStatus, cost_note
from studiolo.kernel import Kernel
from studiolo.modules.chat import summary


@pytest.fixture(autouse=True)
def _restore_shipped_prices():
    """The price snapshot is process-global; every test starts and ends on shipped data."""
    model_prices.forget_prices()
    yield
    model_prices.forget_prices()


def _save(
    kernel: Kernel, name: str = "fast", provider: str = "openai", model: str = "m", **extra: object
) -> dict:
    body = {"name": name, "provider": provider, "model": model, **extra}
    return dump(call(kernel, "profiles.save", body))


def _profile(kernel: Kernel, name: str = "fast") -> ModelProfile:
    with kernel.uow(write=False) as uow:
        found = profile_store.resolve_profile(uow.session, name)
    assert found is not None
    return found[0]


def _priced_by_pydantic_ai(
    model_name: str,
    *,
    provider_name: str,
    provider_url: str | None,
    input_tokens: int = 1000,
    output_tokens: int = 500,
    cache_read_tokens: int = 0,
) -> Decimal | None:
    """Run a scripted pydantic-ai agent and return the `RunUsage.cost` it calculated."""

    def respond(_: list[ModelMessage], __: AgentInfo) -> ModelResponse:
        return ModelResponse(
            parts=[TextPart("ok")],
            usage=RequestUsage(
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                cache_read_tokens=cache_read_tokens,
            ),
            provider_name=provider_name,
            provider_url=provider_url,
        )

    model = FunctionModel(respond, model_name=model_name)
    result = Agent(model).run_sync("hello")
    return result.usage.cost


def _stored_run(kernel: Kernel, name: str, usage: RunUsage) -> RunRecord:
    profile = _profile(kernel, name)
    run_id = run_store.start_run(
        kernel,
        trigger="chat",
        agent_id="studiolo",
        subject="t1",
        model_profile=name,
        profile=profile,
    )
    run_store.finish_run(kernel, run_id, RunStatus.SUCCEEDED, usage=usage, profile=profile)
    return run_store.get_run(kernel, run_id)


def test_prices_and_window_are_saved(kernel: Kernel) -> None:
    saved = _save(
        kernel,
        model="unknown-model",
        input_price_per_mtok=1.5,
        cached_input_price_per_mtok=0.25,
        output_price_per_mtok=4,
        window_size=32_000,
    )
    assert saved["input_price_per_mtok"] == 1.5
    assert saved["cached_input_price_per_mtok"] == 0.25
    assert saved["output_price_per_mtok"] == 4
    assert saved["window_size"] == 32_000
    listed = dump(call(kernel, "profiles.list"))["profiles"][0]
    assert listed["input_price_per_mtok"] == 1.5
    assert listed["cached_input_price_per_mtok"] == 0.25
    assert listed["output_price_per_mtok"] == 4
    assert listed["window_size"] == 32_000
    profile = _profile(kernel)
    assert profile.input_price_per_mtok == 1.5
    assert profile.cached_input_price_per_mtok == 0.25
    assert profile.output_price_per_mtok == 4
    assert profile.window_size == 32_000
    assert context_window(profile) == 32_000


@pytest.mark.parametrize(
    "extra",
    [
        {"input_price_per_mtok": 1},
        {"output_price_per_mtok": 2},
        {"cached_input_price_per_mtok": 0.5},
        {"input_price_per_mtok": 1, "cached_input_price_per_mtok": 0.5},
        {"input_price_per_mtok": -1, "output_price_per_mtok": 2},
        {"input_price_per_mtok": 1, "output_price_per_mtok": 2, "window_size": 0},
    ],
)
def test_partial_or_invalid_prices_are_refused(extra: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ProfileSaveInput.model_validate(
            {"name": "fast", "provider": "openai", "model": "m", **extra}
        )


def test_unknown_model_gets_own_price_through_pydantic_ai(kernel: Kernel) -> None:
    _save(
        kernel,
        model="brand-new-model",
        input_price_per_mtok=1,
        cached_input_price_per_mtok=0.25,
        output_price_per_mtok=2,
    )
    cost = _priced_by_pydantic_ai(
        "brand-new-model",
        provider_name="openai",
        provider_url="https://api.openai.com/v1/",
        cache_read_tokens=200,
    )
    assert cost == Decimal("0.00185")
    run = _stored_run(kernel, "fast", RunUsage(input_tokens=1000, output_tokens=500, cost=cost))
    assert run.cost_usd == pytest.approx(0.00185)
    assert cost_note(run) is None


def test_known_model_keeps_shipped_price_at_its_own_address(kernel: Kernel) -> None:
    _save(kernel, model="gpt-4o")
    shipped = _priced_by_pydantic_ai(
        "gpt-4o",
        provider_name="openai",
        provider_url="https://api.openai.com/v1/",
        cache_read_tokens=200,
    )
    assert shipped == Decimal("0.00725")
    # An own price on the same known model does not replace the shipped price at OpenAI's address.
    _save(
        kernel,
        model="gpt-4o",
        input_price_per_mtok=1,
        output_price_per_mtok=2,
    )
    again = _priced_by_pydantic_ai(
        "gpt-4o",
        provider_name="openai",
        provider_url="https://api.openai.com/v1/",
        cache_read_tokens=200,
    )
    assert again == shipped


def test_custom_address_serving_gpt_4o_needs_its_own_price(kernel: Kernel) -> None:
    address = "https://custom.example/v1"
    _save(kernel, name="proxy", provider="openai", model="gpt-4o", base_url=address)
    # The stored run is unknown without an own price, even though the model name is known.
    priced = _priced_by_pydantic_ai(
        "gpt-4o",
        provider_name="openai",
        provider_url=f"{address}/",
        cache_read_tokens=200,
    )
    # pydantic-ai's own lookup falls back to the provider id here; the run still stores no cost.
    assert priced == Decimal("0.00725")
    run = _stored_run(kernel, "proxy", RunUsage(input_tokens=1000, output_tokens=500, cost=priced))
    assert run.cost_usd is None
    assert run.is_local is False
    assert cost_note(run) == "price unknown"

    _save(
        kernel,
        name="proxy",
        provider="openai",
        model="gpt-4o",
        base_url=address,
        input_price_per_mtok=1,
        cached_input_price_per_mtok=0.5,
        output_price_per_mtok=2,
    )
    own = _priced_by_pydantic_ai(
        "gpt-4o",
        provider_name="openai",
        provider_url=f"{address}/",
        cache_read_tokens=200,
    )
    assert own == Decimal("0.0019")
    run = _stored_run(kernel, "proxy", RunUsage(input_tokens=1000, output_tokens=500, cost=own))
    assert run.cost_usd == pytest.approx(0.0019)
    assert cost_note(run) is None


def test_two_addresses_with_one_model_id_keep_two_prices(kernel: Kernel) -> None:
    first = "https://first.example/v1"
    second = "https://second.example/v1"
    _save(
        kernel,
        name="first",
        provider="openai",
        model="shared-model",
        base_url=first,
        input_price_per_mtok=1,
        output_price_per_mtok=2,
    )
    _save(
        kernel,
        name="second",
        provider="openai_compatible",
        model="shared-model",
        base_url=second,
        input_price_per_mtok=10,
        output_price_per_mtok=20,
    )
    one = _priced_by_pydantic_ai("shared-model", provider_name="openai", provider_url=f"{first}/")
    two = _priced_by_pydantic_ai("shared-model", provider_name="openai", provider_url=f"{second}/")
    assert one == Decimal("0.002")
    assert two == Decimal("0.02")

    # Profiles at one address and model share one price (the first by name).
    _save(
        kernel,
        name="first-copy",
        provider="openai",
        model="shared-model",
        base_url=first,
        input_price_per_mtok=9,
        output_price_per_mtok=9,
    )
    assert _priced_by_pydantic_ai(
        "shared-model", provider_name="openai", provider_url=f"{first}/"
    ) == Decimal("0.002")


@pytest.mark.parametrize(
    ("saved_url", "normalized", "reported_url"),
    [
        ("https://Custom.Example/v1", "https://custom.example/v1", "https://custom.example/v1/"),
        (
            "https://custom.example:443/v1",
            "https://custom.example/v1",
            "https://custom.example/v1/",
        ),
        ("http://Custom.Example:80/v1/", "http://custom.example/v1", "http://custom.example/v1"),
    ],
)
def test_custom_address_matches_after_normalising(
    kernel: Kernel, saved_url: str, normalized: str, reported_url: str
) -> None:
    saved = _save(
        kernel,
        name="proxy",
        provider="openai",
        model="gpt-4o",
        base_url=saved_url,
        input_price_per_mtok=1,
        output_price_per_mtok=2,
    )
    assert saved["base_url"] == normalized
    cost = _priced_by_pydantic_ai("gpt-4o", provider_name="openai", provider_url=reported_url)
    assert cost == Decimal("0.002")


def _run_record(kernel: Kernel, name: str, cost: Decimal) -> RunRecord:
    return _stored_run(kernel, name, RunUsage(input_tokens=1000, output_tokens=500, cost=cost))


def test_ollama_and_loopback_stay_local_no_charge_even_with_own_price(kernel: Kernel) -> None:
    common = {"input_price_per_mtok": 1, "output_price_per_mtok": 2}
    _save(kernel, name="local-ollama", provider="ollama", model="llama3", **common)
    _save(
        kernel,
        name="local-compatible",
        provider="openai_compatible",
        model="gpt-4o",
        base_url="http://localhost:1234/v1",
        **common,
    )
    for name in ("local-ollama", "local-compatible"):
        run = _run_record(kernel, name, Decimal("0.002"))
        assert run.cost_usd is None
        assert run.is_local is True
        assert cost_note(run) == "local, no charge"
    assert not model_prices.charges_by_own_price(_profile(kernel, "local-ollama"))
    assert not model_prices.charges_by_own_price(_profile(kernel, "local-compatible"))


def test_typed_window_replaces_default_and_moves_compaction_point() -> None:
    unknown = ModelProfile("fast", "openai_compatible", "my-model", "https://custom.example/v1")
    assert context_window(unknown) == 8192
    assert known_context_window(unknown) is None
    assert summary.compact_at(context_window(unknown)) == 5734

    typed = ModelProfile(
        "fast", "openai_compatible", "my-model", "https://custom.example/v1", window_size=32_768
    )
    assert known_context_window(typed) == 32_768
    assert context_window(typed) == 32_768
    assert summary.compact_at(context_window(typed)) == 22_937
    assert summary.compact_at(context_window(typed)) > summary.compact_at(8192)


def test_typed_window_is_sent_to_ollama() -> None:
    def respond(_n: int, handler: object) -> None:
        ndjson(handler)  # type: ignore[arg-type]
        write(handler, message={"content": "ok"})  # type: ignore[arg-type]
        write(handler, done=True, done_reason="stop", prompt_eval_count=10, eval_count=2)  # type: ignore[arg-type]

    with server(respond) as (address, requests):
        model = resolve_model(
            ModelProfile("fast", "ollama", "demo", address, window_size=32_768),
            thinking=True,
        )
        assert isinstance(model, NativeOllamaModel)
        assert model.context_size == 32_768
        result = asyncio.run(Agent(model).run("hello"))
        assert result.output == "ok"
    assert requests[0]["options"]["num_ctx"] == 32_768
