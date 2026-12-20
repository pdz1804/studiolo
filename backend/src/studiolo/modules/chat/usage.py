"""What one chat has used and cost so far, for the context ring and its hover card."""

import math
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import specs
from studiolo.agents.profile_store import resolve_profile
from studiolo.agents.profiles import UNKNOWN_CONTEXT_WINDOW, ModelProfile, known_context_window
from studiolo.contracts.chat import ChatUsage
from studiolo.contracts.errors import AppError
from studiolo.kernel import Kernel
from studiolo.modules.chat import store, summary


def _profile_for(kernel: Kernel, session: Session, agent_id: str) -> ModelProfile | None:
    """Resolve the profile the thread's agent uses, or None when it is gone or not set up."""
    try:
        record = specs.find(kernel.home, agent_id)
    except AppError:
        return None
    if record.spec is None:
        return None
    found = resolve_profile(session, record.spec.profile)
    return None if found is None else found[0]


def _has_usage(row: tuple[object, ...]) -> bool:
    _, _, _, _, input_tokens, output_tokens, cache_read, cache_write, reasoning, last_input = row
    counted = (input_tokens, output_tokens, cache_read, cache_write, reasoning)
    used_tokens = any(int(str(value or 0)) > 0 for value in counted)
    return used_tokens or last_input is not None


def _cost(runs: list[tuple[object, ...]]) -> tuple[float | None, int, int, str | None]:
    """Sum priced runs and say how many finished runs were left out.

    Each row is `(cost_usd, price_version, is_local, finished_at, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens, reasoning_tokens, last_request_input_tokens)`. Local
    runs are never charged and are not counted as left out; runs with no recorded usage (failed or
    stopped before the first token) are left out of the count too; unknown is never zero, so no
    priced run gives a label.
    """
    priced: list[float] = []
    unpriced = 0
    before_tracking = 0
    unknown = 0
    any_local = False
    any_no_usage = False
    for row in runs:
        cost_usd, price_version, is_local, finished_at = row[:4]
        local = is_local is not None and bool(is_local)
        any_local = any_local or local
        if local:
            continue
        if cost_usd is not None:
            priced.append(float(str(cost_usd)))
            continue
        if not _has_usage(row):
            any_no_usage = True
            continue
        unpriced += 1
        if price_version is None and finished_at is not None:
            before_tracking += 1
        else:
            unknown += 1
    if priced:
        return math.fsum(priced), len(priced), unpriced, None
    if unpriced == 0:
        if not runs:
            return 0.0, 0, 0, None
        if any_local:
            return None, 0, 0, "local, no charge"
        if any_no_usage:
            return None, 0, 0, "no usage"
    if unknown:
        return None, 0, unpriced, "price unknown"
    if before_tracking:
        return None, 0, unpriced, "before cost tracking"
    return None, 0, unpriced, "price unknown"


def thread_usage(kernel: Kernel, session: Session, thread_id: UUID) -> ChatUsage:
    """Return the context size, cost, model and summary of one thread."""
    thread = store.get_thread(session, thread_id)
    profile = _profile_for(kernel, session, thread.agent_id)
    window = known_context_window(profile) or UNKNOWN_CONTEXT_WINDOW
    context_tokens = int(
        session.execute(
            text(
                "SELECT last_request_input_tokens FROM runs "
                "WHERE subject = :s AND trigger = 'chat' AND finished_at IS NOT NULL AND "
                "last_request_input_tokens IS NOT NULL "
                "ORDER BY started_at DESC, id DESC LIMIT 1"
            ),
            {"s": str(thread_id)},
        ).scalar_one_or_none()
        or 0
    )
    runs = [
        tuple(row)
        for row in session.execute(
            text(
                "SELECT cost_usd, price_version, is_local, finished_at, input_tokens, "
                "output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, "
                "last_request_input_tokens FROM runs "
                "WHERE subject = :s AND trigger IN ('chat', 'chat.summary') "
                "AND finished_at IS NOT NULL"
            ),
            {"s": str(thread_id)},
        ).all()
    ]
    cost_usd, priced_runs, unpriced_runs, cost_note = _cost(runs)
    provider = None if profile is None else profile.provider
    model = None if profile is None else profile.model
    if model is None:
        latest = session.execute(
            text(
                "SELECT provider, model_id FROM runs "
                "WHERE subject = :s AND trigger = 'chat' AND model_id IS NOT NULL "
                "ORDER BY started_at DESC, id DESC LIMIT 1"
            ),
            {"s": str(thread_id)},
        ).first()
        if latest is not None:
            provider = None if latest[0] is None else str(latest[0])
            model = None if latest[1] is None else str(latest[1])
    value, summary_messages = store.saved_summary(session, thread_id)
    return ChatUsage(
        context_tokens=context_tokens,
        context_window=window,
        compact_at=summary.compact_at(window),
        provider=provider,
        model=model,
        cost_usd=cost_usd,
        priced_runs=priced_runs,
        unpriced_runs=unpriced_runs,
        cost_note=cost_note,
        summary=value,
        summary_messages=summary_messages,
    )
