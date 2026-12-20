"""The chat's context ring, its cost and its summary, read through `chat.threads.usage`."""

import math
from decimal import Decimal
from uuid import UUID

import pytest
from pydantic_ai.usage import RunUsage
from sqlalchemy import text
from tests.lib_helpers import call, dump

from studiolo.agents import profile_store, run_store
from studiolo.agents.profiles import ModelProfile
from studiolo.contracts.chat import ChatUsage
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.profiles import ProfileSaveInput, Provider
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Kernel
from studiolo.modules.chat import store


def _save_profile(
    kernel: Kernel,
    name: str = "fast",
    *,
    provider: Provider = "google",
    model: str = "gemini-2.5-flash",
    base_url: str | None = None,
    window_size: int | None = None,
    input_price_per_mtok: float | None = None,
    output_price_per_mtok: float | None = None,
) -> None:
    with kernel.uow() as uow:
        profile_store.save_profile(
            uow.session,
            ProfileSaveInput(
                name=name,
                provider=provider,
                model=model,
                base_url=base_url,
                window_size=window_size,
                input_price_per_mtok=input_price_per_mtok,
                output_price_per_mtok=output_price_per_mtok,
            ),
        )


def _thread(kernel: Kernel, agent_id: str = "librarian") -> UUID:
    with kernel.uow() as uow:
        return store.create_thread(uow.session, agent_id, "Context test").id


def _finish(
    kernel: Kernel,
    thread_id: UUID,
    *,
    trigger: str = "chat",
    profile: str = "fast",
    cost: Decimal | None = Decimal("0.0100"),
    last_input: int | None = 120,
    input_tokens: int = 200,
    output_tokens: int = 40,
    cache_read: int = 0,
) -> UUID:
    with kernel.uow(write=False) as uow:
        found = profile_store.resolve_profile(uow.session, profile)
    resolved = None if found is None else found[0]
    run_id = run_store.start_run(
        kernel,
        trigger=trigger,
        agent_id="librarian",
        subject=str(thread_id),
        model_profile=profile,
        profile=resolved,
    )
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cache_read_tokens=cache_read,
            cost=cost,
        ),
        last_request_input_tokens=last_input,
        profile=resolved,
    )
    return run_id


def _usage(kernel: Kernel, thread_id: UUID) -> ChatUsage:
    return ChatUsage.model_validate(dump(call(kernel, "chat.threads.usage", {"id": thread_id})))


def test_chat_cost_equals_the_sum_of_its_runs_summaries_included(kernel: Kernel) -> None:
    """Story 2: the chat's cost is the sum of its runs, including the compaction summaries."""
    _save_profile(kernel, window_size=100_000)
    thread = _thread(kernel)
    _finish(kernel, thread, cost=Decimal("0.0100"), last_input=140)
    _finish(kernel, thread, cost=Decimal("0.0200"), last_input=250)
    summary_run = _finish(
        kernel, thread, trigger="chat.summary", cost=Decimal("0.0050"), last_input=99_999
    )
    assert summary_run is not None

    # Runs of another chat and runs of another kind never count towards this chat.
    other = _thread(kernel)
    _finish(kernel, other, cost=Decimal("5.0000"))
    automation = run_store.start_run(
        kernel,
        trigger="automation",
        agent_id="librarian",
        subject=str(thread),
        model_profile="fast",
    )
    run_store.finish_run(
        kernel,
        automation,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=10, output_tokens=5, cost=Decimal("2.0000")),
        profile=ModelProfile(name="fast", provider="google", model="gemini-2.5-flash"),
    )

    with kernel.uow() as uow:
        assert store.save_summary(uow.session, thread, "Remembered older turns.", 4, 0)

    usage = _usage(kernel, thread)
    assert math.isclose(usage.cost_usd or 0.0, 0.0350, abs_tol=1e-9)
    assert usage.priced_runs == 3
    assert usage.unpriced_runs == 0
    assert usage.cost_note is None
    # The context is the latest chat request's input, not the summary's.
    assert usage.context_tokens == 250
    assert usage.context_window == 100_000
    assert usage.compact_at == 70_000
    assert usage.provider == "google"
    assert usage.model == "gemini-2.5-flash"
    assert usage.summary == "Remembered older turns."
    assert usage.summary_messages == 4


def test_local_runs_read_no_charge_and_are_not_left_out(kernel: Kernel) -> None:
    """Ollama and loopback say 'local, no charge', even when a price is typed on the profile."""
    _save_profile(
        kernel,
        provider="ollama",
        model="llama3",
        input_price_per_mtok=1.0,
        output_price_per_mtok=2.0,
    )
    thread = _thread(kernel)
    _finish(kernel, thread, cost=None, last_input=300)

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "local, no charge"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 0
    # An unknown window (Ollama without a typed one) is 8,192 tokens and compacts at 70%.
    assert usage.context_window == 8192
    assert usage.compact_at == 5734


def test_custom_address_without_own_price_reads_price_unknown(kernel: Kernel) -> None:
    """A custom address with no owner price is 'price unknown' and is counted as left out."""
    _save_profile(
        kernel, provider="openai_compatible", model="gpt-4o", base_url="https://custom.example/v1"
    )
    thread = _thread(kernel)
    _finish(kernel, thread, cost=Decimal("0.9000"), last_input=400)

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "price unknown"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 1


def test_old_runs_read_before_cost_tracking(kernel: Kernel) -> None:
    """Runs finished before cost tracking have no price version and read 'before cost tracking'."""
    _save_profile(kernel)
    thread = _thread(kernel)
    run_id = _finish(kernel, thread, cost=Decimal("0.0100"))
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "UPDATE runs SET cost_usd = NULL, price_version = NULL, is_local = NULL "
                "WHERE id = :i"
            ),
            {"i": str(run_id)},
        )

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "before cost tracking"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 1


def test_totals_say_how_many_runs_they_leave_out(kernel: Kernel) -> None:
    """Priced runs sum up; local runs are not 'left out', unknown non-local runs are counted."""
    _save_profile(kernel)
    thread = _thread(kernel)
    _finish(kernel, thread, cost=Decimal("0.0200"))
    _finish(kernel, thread, trigger="chat.summary", cost=Decimal("0.0100"))

    # A local run on the same chat never counts as left out.
    with kernel.uow() as uow:
        profile_store.save_profile(
            uow.session,
            ProfileSaveInput(name="local", provider="ollama", model="llama3"),
        )
    _finish(kernel, thread, profile="local", cost=Decimal("9.0000"))

    # A remote run with a price the app does not know is left out and counted.
    with kernel.uow() as uow:
        profile_store.save_profile(
            uow.session,
            ProfileSaveInput(
                name="custom",
                provider="openai_compatible",
                model="gpt-4o",
                base_url="https://custom.example/v1",
            ),
        )
    _finish(kernel, thread, profile="custom", cost=Decimal("4.0000"))

    usage = _usage(kernel, thread)
    assert math.isclose(usage.cost_usd or 0.0, 0.0300, abs_tol=1e-9)
    assert usage.priced_runs == 2
    assert usage.unpriced_runs == 1
    assert usage.cost_note is None


def test_a_new_chat_costs_zero_and_has_no_summary(kernel: Kernel) -> None:
    """With no runs yet the estimate is $0.00, with no label and no summary."""
    _save_profile(kernel)
    thread = _thread(kernel)

    usage = _usage(kernel, thread)
    assert usage.context_tokens == 0
    assert usage.cost_usd == 0.0
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 0
    assert usage.cost_note is None
    assert usage.summary == ""
    assert usage.summary_messages == 0
    assert usage.provider == "google"
    assert usage.model == "gemini-2.5-flash"


def test_missing_profile_uses_the_default_window_and_model_from_the_latest_run(
    kernel: Kernel,
) -> None:
    """When the profile is gone the window is 8,192; the last chat run still names its model."""
    _save_profile(kernel)
    thread = _thread(kernel)
    _finish(kernel, thread, cost=Decimal("0.0100"), last_input=64)
    with kernel.uow() as uow:
        profile_store.delete_profile(uow.session, "fast")

    usage = _usage(kernel, thread)
    assert usage.context_window == 8192
    assert usage.compact_at == 5734
    assert usage.provider == "google"
    assert usage.model == "gemini-2.5-flash"
    assert math.isclose(usage.cost_usd or 0.0, 0.01, abs_tol=1e-9)
    assert usage.cost_note is None


def test_a_run_without_a_usable_profile_reads_price_unknown(kernel: Kernel) -> None:
    """A run whose profile was missing when it finished is unpriced, never $0."""
    thread = _thread(kernel)
    _finish(kernel, thread, profile="missing", cost=None, last_input=64)

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "price unknown"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 1
    assert usage.context_window == 8192
    assert usage.compact_at == 5734


def test_a_run_that_failed_before_using_tokens_reads_no_usage(kernel: Kernel) -> None:
    """A failed run with no recorded usage is not an unknown price and is not left out."""
    _save_profile(kernel)
    thread = _thread(kernel)
    with kernel.uow(write=False) as uow:
        found = profile_store.resolve_profile(uow.session, "fast")
    resolved = None if found is None else found[0]
    run_id = run_store.start_run(
        kernel,
        trigger="chat",
        agent_id="librarian",
        subject=str(thread),
        model_profile="fast",
        profile=resolved,
    )
    run_store.finish_run(kernel, run_id, RunStatus.FAILED, usage=None, profile=resolved)

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "no usage"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 0


def test_old_and_current_unpriced_runs_read_price_unknown(kernel: Kernel) -> None:
    """A current unknown-price run wins over an old pre-tracking run so the link can show."""
    _save_profile(kernel)
    thread = _thread(kernel)
    old = _finish(kernel, thread, cost=Decimal("0.0100"))
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "UPDATE runs SET cost_usd = NULL, price_version = NULL, is_local = NULL "
                "WHERE id = :i"
            ),
            {"i": str(old)},
        )
    with kernel.uow() as uow:
        profile_store.save_profile(
            uow.session,
            ProfileSaveInput(
                name="custom",
                provider="openai_compatible",
                model="gpt-4o",
                base_url="https://custom.example/v1",
            ),
        )
    _finish(kernel, thread, profile="custom", cost=Decimal("4.0000"))

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "price unknown"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 2


def test_a_local_run_is_never_charged_even_with_a_stored_cost(kernel: Kernel) -> None:
    """Local runs are ignored before any stored cost is summed into the chat total."""
    _save_profile(kernel, provider="ollama", model="llama3")
    thread = _thread(kernel)
    run_id = _finish(kernel, thread, cost=None)
    with kernel.uow() as uow:
        uow.session.execute(
            text("UPDATE runs SET cost_usd = 9.0 WHERE id = :i"), {"i": str(run_id)}
        )

    usage = _usage(kernel, thread)
    assert usage.cost_usd is None
    assert usage.cost_note == "local, no charge"
    assert usage.priced_runs == 0
    assert usage.unpriced_runs == 0


def test_a_known_thread_is_required(kernel: Kernel) -> None:
    """A thread that does not exist is NOT_FOUND, as every thread action says."""
    with pytest.raises(AppError) as caught:
        call(kernel, "chat.threads.usage", {"id": "00000000-0000-0000-0000-000000000000"})
    assert caught.value.code == ErrorCode.NOT_FOUND
