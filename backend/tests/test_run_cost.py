"""Tests for per-run cost, token breakdown, provider/model, locality and immutability."""

import asyncio
from decimal import Decimal

import pytest
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.usage import RequestUsage, RunUsage
from sqlalchemy import text

from studiolo.agents import profile_store, run_store, specs
from studiolo.agents.distiller import DistillSource, distill
from studiolo.agents.headless import run_headless
from studiolo.agents.profiles import ModelProfile, is_local_profile, is_loopback_url
from studiolo.agents.runtime import compose
from studiolo.contracts.ids import new_id
from studiolo.contracts.profiles import ProfileSaveInput, Provider
from studiolo.contracts.runs import RunStatus, cost_note
from studiolo.kernel import Kernel
from studiolo.modules.chat import store as chat_store
from studiolo.modules.chat import summary as chat_summary
from studiolo.modules.chat.stream import _Recorder


def _save_profile(
    kernel: Kernel,
    name: str,
    provider: Provider,
    model: str,
    base_url: str | None = None,
) -> None:
    with kernel.uow() as uow:
        profile_store.save_profile(
            uow.session,
            ProfileSaveInput(name=name, provider=provider, model=model, base_url=base_url),
        )


def _usage_model(
    reply: str,
    *,
    input_tokens: int = 120,
    output_tokens: int = 40,
    cache_read: int = 30,
    cache_write: int = 10,
    reasoning: int = 15,
    cost: Decimal | None = Decimal("0.0125"),
    provider_name: str = "google-gla",
    tool_call: tuple[str, dict[str, object]] | None = None,
) -> FunctionModel:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        del messages, info
        parts = (
            [ToolCallPart(tool_name=tool_call[0], args=tool_call[1])]
            if tool_call is not None
            else [TextPart(reply)]
        )
        return ModelResponse(
            parts=parts,
            usage=RequestUsage(
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                cache_read_tokens=cache_read,
                cache_write_tokens=cache_write,
                output_reasoning_tokens=reasoning,
                cost=cost,
            ),
            provider_name=provider_name,
        )

    return FunctionModel(respond)


def test_every_kind_of_run_records_cost_and_profile_provider(kernel: Kernel) -> None:
    """Chat, summary, automation and capture runs store provider, model, tokens, cost & version."""
    _save_profile(kernel, "fast", "google", "gemini-2.5-flash")
    version = run_store.current_price_version()
    assert version

    # 1. Chat run via _Recorder (matches stream.py path).
    chat_profile = ModelProfile(name="fast", provider="google", model="gemini-2.5-flash")
    chat_run_id = run_store.start_run(
        kernel,
        trigger="chat",
        agent_id="studiolo",
        subject="t1",
        model_profile="fast",
        profile=chat_profile,
    )
    recorder = _Recorder(kernel, chat_run_id, profile=chat_profile)
    recorder.usage = RunUsage(
        input_tokens=200,
        output_tokens=50,
        cache_read_tokens=40,
        cache_write_tokens=20,
        output_reasoning_tokens=12,
        cost=Decimal("0.0042"),
    )
    recorder.finish(RunStatus.SUCCEEDED)

    # 2. Summary run via Summarizer.compact.
    with kernel.uow() as uow:
        thread = chat_store.create_thread(uow.session, "Summary thread", "studiolo")
    summarizer = chat_summary.Summarizer(
        kernel,
        thread.id,
        "studiolo",
        "fast",
        _usage_model("Short summary.", provider_name="google-gla", cost=Decimal("0.0021")),
        8192,
    )
    history: list[ModelMessage] = [
        _user_message("Hello"),
        ModelResponse(parts=[TextPart("Hi there!")]),
    ]
    summary_text = asyncio.run(summarizer.compact(history, "", 0, 2))
    assert summary_text == "Short summary."

    # 3. Automation run via run_headless.
    spec = specs.find(kernel.home, "studiolo").spec
    assert spec is not None
    composed = compose(kernel, spec, None)
    auto_result = asyncio.run(
        run_headless(
            kernel,
            spec,
            composed,
            _usage_model("Done.", provider_name="google-gla", cost=Decimal("0.0033")),
            "Do a check",
            subject="auto-1",
            tainted=False,
        )
    )
    assert auto_result.status is RunStatus.SUCCEEDED

    # 4. Capture run via distiller.distill.
    called = False

    def capture_respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        nonlocal called
        del messages, info
        if not called:
            called = True
            return ModelResponse(
                parts=[
                    ToolCallPart(
                        tool_name="library_draft",
                        args={"title": "Note", "body": "Summary body", "tags": ["test"]},
                    )
                ],
                usage=RequestUsage(
                    input_tokens=100,
                    output_tokens=30,
                    cache_read_tokens=25,
                    cache_write_tokens=5,
                    output_reasoning_tokens=7,
                    cost=Decimal("0.0010"),
                ),
                provider_name="google-gla",
            )
        return ModelResponse(
            parts=[TextPart("Saved.")],
            usage=RequestUsage(
                input_tokens=20,
                output_tokens=10,
                cache_read_tokens=5,
                cache_write_tokens=0,
                output_reasoning_tokens=3,
                cost=Decimal("0.0005"),
            ),
            provider_name="google-gla",
        )

    snapshot_id = new_id()
    with kernel.uow() as uow:
        uow.session.execute(
            text(
                "INSERT INTO source_snapshots (id, url, final_url, title, content, sha256, "
                "status, created) VALUES (:i, 'https://example.com', 'https://example.com', "
                "'Ex', 'Hi', 'hash', 'fetched', 't0')"
            ),
            {"i": str(snapshot_id)},
        )
    source = DistillSource(
        snapshot_id=snapshot_id, url="https://example.com", title="Ex", text="Hi"
    )
    distill_result = asyncio.run(distill(kernel, source, FunctionModel(capture_respond), "fast"))
    assert distill_result.status is RunStatus.SUCCEEDED

    runs = {r.trigger: r for r in run_store.list_runs(kernel, 20)}
    assert set(runs) == {"chat", "chat.summary", "automation", "capture"}

    expected_costs = {
        "chat": 0.0042,
        "chat.summary": 0.0021,
        "automation": 0.0033,
        "capture": 0.0015,
    }
    expected_cache = {
        "chat": (40, 20, 12),
        "chat.summary": (30, 10, 15),
        "automation": (30, 10, 15),
        "capture": (30, 5, 10),
    }
    for trigger, run in runs.items():
        # Stores the profile's provider ("google"), never pydantic-ai's system ("google-gla").
        assert run.provider == "google"
        assert run.model_id == "gemini-2.5-flash"
        assert (run.cache_read_tokens, run.cache_write_tokens, run.reasoning_tokens) == (
            expected_cache[trigger]
        )
        assert run.cost_usd == pytest.approx(expected_costs[trigger])
        assert run.price_version == version
        assert run.is_local is False
        assert cost_note(run) is None


def _user_message(content: str) -> ModelMessage:
    from pydantic_ai.messages import ModelRequest

    return ModelRequest(parts=[UserPromptPart(content)])


@pytest.mark.parametrize(
    ("provider", "model", "base_url", "expected_local", "expected_note"),
    [
        ("ollama", "gpt-4o", None, True, "local, no charge"),
        ("ollama", "llama3", "http://192.168.1.10:11434/v1", True, "local, no charge"),
        ("openai", "gpt-4o", "http://localhost:8080/v1", True, "local, no charge"),
        ("openai_compatible", "gpt-4o", "http://127.0.0.1:8000/v1", True, "local, no charge"),
        ("openai_compatible", "gpt-4o", "http://[::1]:8000/v1", True, "local, no charge"),
        ("openai", "gpt-4o", "https://proxy.example.com/v1", False, "price unknown"),
        ("openai_compatible", "gpt-4o", "https://api.other.example/v1", False, "price unknown"),
    ],
)
def test_custom_ollama_and_compatible_never_use_shipped_price(
    kernel: Kernel,
    provider: Provider,
    model: str,
    base_url: str | None,
    expected_local: bool,
    expected_note: str,
) -> None:
    """Shipped prices are never stored for Ollama, custom addresses or OpenAI-compatible servers."""
    profile_name = "custom-test"
    _save_profile(kernel, profile_name, provider, model, base_url=base_url)
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile=profile_name
    )
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=100, output_tokens=50, cost=Decimal("0.05")),
    )
    saved = run_store.get_run(kernel, run_id)
    assert saved.provider == provider
    assert saved.model_id == model
    assert saved.cost_usd is None
    assert saved.is_local is expected_local
    assert cost_note(saved) == expected_note


def test_deleted_custom_profile_stores_no_cost(kernel: Kernel) -> None:
    """Deleting a custom-address profile mid-run never falls back to a shipped price."""
    _save_profile(kernel, "proxy", "openai", "gpt-4o", base_url="https://proxy.example.com/v1")
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile="proxy"
    )
    with kernel.uow() as uow:
        profile_store.delete_profile(uow.session, "proxy")
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=100, output_tokens=20, cost=Decimal("0.05")),
    )
    saved = run_store.get_run(kernel, run_id)
    assert saved.cost_usd is None
    assert saved.provider == "openai"
    assert saved.model_id == "gpt-4o"
    assert saved.is_local is False
    assert cost_note(saved) == "price unknown"


def test_changed_profile_uses_start_facts(kernel: Kernel) -> None:
    """Editing a profile mid-run prices the run from the profile it started with."""
    _save_profile(kernel, "proxy", "openai", "gpt-4o", base_url="http://localhost:8000/v1")
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile="proxy"
    )
    _save_profile(kernel, "proxy", "openai", "gpt-4o")
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=100, output_tokens=20, cost=Decimal("0.05")),
    )
    saved = run_store.get_run(kernel, run_id)
    assert saved.cost_usd is None
    assert saved.is_local is True
    assert cost_note(saved) == "local, no charge"


def test_unconfigured_profile_reads_price_unknown(kernel: Kernel) -> None:
    """A finished run whose profile never resolved reads 'price unknown', not pre-tracking."""
    run_id = run_store.start_run(
        kernel, trigger="capture", agent_id="studiolo", subject="t1", model_profile="fast"
    )
    run_store.finish_run(kernel, run_id, RunStatus.FAILED, error="model unavailable")
    saved = run_store.get_run(kernel, run_id)
    assert saved.price_version is not None
    assert saved.provider is None
    assert saved.is_local is None
    assert cost_note(saved) == "price unknown"


def test_local_and_remote_unknown_can_be_told_apart(kernel: Kernel) -> None:
    """The per-run `is_local` mark distinguishes local runs from remote unpriced runs."""
    _save_profile(kernel, "local-p", "ollama", "llama3")
    _save_profile(
        kernel, "remote-p", "openai_compatible", "some-model", base_url="https://llm.example/v1"
    )
    local_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile="local-p"
    )
    run_store.finish_run(kernel, local_id, RunStatus.SUCCEEDED, usage=RunUsage(input_tokens=50))
    remote_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t2", model_profile="remote-p"
    )
    run_store.finish_run(kernel, remote_id, RunStatus.SUCCEEDED, usage=RunUsage(input_tokens=50))

    local_run = run_store.get_run(kernel, local_id)
    remote_run = run_store.get_run(kernel, remote_id)
    assert local_run.is_local is True
    assert local_run.cost_usd is None
    assert cost_note(local_run) == "local, no charge"
    assert remote_run.is_local is False
    assert remote_run.cost_usd is None
    assert cost_note(remote_run) == "price unknown"


def test_no_price_gives_empty_cost_never_zero(kernel: Kernel) -> None:
    """A run with no price from pydantic-ai stores NULL, never 0."""
    _save_profile(kernel, "fast", "openai", "some-unknown-model")
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile="fast"
    )
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=100, output_tokens=20, cost=None),
    )
    saved = run_store.get_run(kernel, run_id)
    assert saved.cost_usd is None
    assert saved.is_local is False
    assert cost_note(saved) == "price unknown"


def test_old_runs_stay_empty_and_read_before_cost_tracking(kernel: Kernel) -> None:
    """A run row inserted without cost columns stays NULL and reads 'before cost tracking'."""
    old_id = new_id()
    with kernel.db.engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO runs (id, trigger, status, agent_id, subject, model_profile, "
                "input_tokens, output_tokens, started_at, finished_at) "
                "VALUES (:i, 'chat', 'succeeded', 'studiolo', 't1', 'fast', 10, 5, 't0', 't1')"
            ),
            {"i": str(old_id)},
        )
    old_run = run_store.get_run(kernel, old_id)
    assert old_run.provider is None
    assert old_run.model_id is None
    assert old_run.cache_read_tokens is None
    assert old_run.cache_write_tokens is None
    assert old_run.reasoning_tokens is None
    assert old_run.cost_usd is None
    assert old_run.price_version is None
    assert old_run.is_local is None
    assert cost_note(old_run) == "before cost tracking"


def test_stored_cost_never_changes(kernel: Kernel) -> None:
    """Calling finish_run again on a finished run never overwrites its stored cost."""
    _save_profile(kernel, "fast", "openai", "gpt-4o")
    profile = ModelProfile(name="fast", provider="openai", model="gpt-4o")
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject="t1", model_profile="fast",
        profile=profile,
    )  # fmt: skip
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.SUCCEEDED,
        usage=RunUsage(input_tokens=100, output_tokens=20, cost=Decimal("0.01")),
        profile=profile,
    )
    first = run_store.get_run(kernel, run_id)
    run_store.finish_run(
        kernel,
        run_id,
        RunStatus.FAILED,
        error="late overwrite",
        usage=RunUsage(input_tokens=999, output_tokens=999, cost=Decimal("9.99")),
        profile=profile,
    )
    second = run_store.get_run(kernel, run_id)
    assert second.status is first.status
    assert second.error is None
    assert second.input_tokens == 100
    assert second.output_tokens == 20
    assert second.cost_usd == pytest.approx(0.01)
    assert second.price_version == first.price_version


def test_is_loopback_and_local_helpers() -> None:
    assert is_loopback_url("http://localhost:11434/v1")
    assert is_loopback_url("http://127.0.0.1:8000/v1")
    assert is_loopback_url("http://127.42.0.1:8000/v1")
    assert is_loopback_url("http://[::1]:8000/v1")
    assert not is_loopback_url("https://api.openai.com/v1")
    assert not is_loopback_url("http://192.168.1.5:8000/v1")
    assert is_local_profile(ModelProfile("p", "ollama", "llama3"))
    assert is_local_profile(ModelProfile("p", "openai", "gpt-4o", base_url="http://localhost:1"))
    assert not is_local_profile(ModelProfile("p", "openai", "gpt-4o"))
    assert not is_local_profile(
        ModelProfile("p", "openai_compatible", "m", base_url="https://example.com/v1")
    )
    assert not is_local_profile(None)
