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


def _cost(runs: list[tuple[object, ...]]) -> tuple[float | None, int, int, str | None]:
    """Sum priced runs and say how many finished runs were left out.

    Each row is `(cost_usd, price_version, is_local, finished_at)`. Local runs are never charged
    and are not counted as left out; unknown is never zero, so no priced run gives a label.
    """
    priced: list[float] = []
    unpriced = 0
    any_local = False
    any_before_tracking = False
    for cost_usd, price_version, is_local, finished_at in runs:
        local = is_local is not None and bool(is_local)
        any_local = any_local or local
        if cost_usd is not None:
            priced.append(float(str(cost_usd)))
            continue
        if local:
            continue
        unpriced += 1
        if price_version is None and finished_at is not None:
            any_before_tracking = True
    if priced:
        return math.fsum(priced), len(priced), unpriced, None
    if unpriced == 0:
        if not runs:
            return 0.0, 0, 0, None
        if any_local:
            return None, 0, 0, "local, no charge"
    if any_before_tracking:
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
                "SELECT cost_usd, price_version, is_local, finished_at FROM runs "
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
