"""Run an agent with no chat attached (automations): same tools, same gate, steps saved live.

The run is driven with `Agent.iter`, so every model request and tool call is on disk before the
next step starts. Writes the agent attempts become pending approvals exactly as in chat; this
module never approves anything.
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from uuid import UUID

from pydantic_ai import Agent, FunctionToolCallEvent, FunctionToolResultEvent
from pydantic_ai.models import Model
from pydantic_ai.usage import RunUsage, UsageLimits
from sqlalchemy.orm import Session

from studiolo.agents import budget, run_store
from studiolo.agents.profile_actions import plain_failure
from studiolo.agents.profile_store import current_profile, settings_for
from studiolo.agents.runtime import Composed, build_agent
from studiolo.agents.tool_picker import pick_for_run
from studiolo.agents.tools import RunDeps
from studiolo.contracts.agents import AgentSpec
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Kernel

log = logging.getLogger(__name__)
BUDGET = UsageLimits(request_limit=12, tool_calls_limit=10)
MAX_SUMMARY = 300


@dataclass(frozen=True)
class HeadlessResult:
    """How one headless run ended."""

    run_id: UUID
    status: RunStatus
    summary: str
    approvals: int
    error: str | None = None


async def run_headless(
    kernel: Kernel,
    spec: AgentSpec,
    composed: Composed,
    model: Model,
    prompt: str,
    *,
    subject: str,
    tainted: bool,
) -> HeadlessResult:
    """Run `spec` once on `prompt`. `tainted` marks runs started by outside content (events)."""

    def check_budget(session: Session) -> None:
        if budget.reached(session, run_store.local_now(kernel)):
            raise AppError(ErrorCode.BUDGET_REACHED, "the monthly budget is reached")

    profile = current_profile(kernel, spec.profile)
    run_id = run_store.start_run(
        kernel, trigger="automation", agent_id=spec.id, subject=subject,
        model_profile=spec.profile, profile=profile, check=check_budget,
    )  # fmt: skip
    deps = RunDeps(kernel=kernel, spec=spec, run_id=run_id, tainted=tainted)
    deps.skills = composed.open_skills
    deps.picks = await asyncio.to_thread(
        pick_for_run, kernel, composed.granted, composed.open_skills, prompt
    )
    approvals = 0

    def note_step(kind: str, name: str | None, detail: str | None) -> None:
        nonlocal approvals
        if kind == "approval":
            approvals += 1
        run_store.record_step(kernel, run_id, kind, name, detail)

    deps.on_step = note_step
    agent: Agent[RunDeps, str] = build_agent(model, spec, composed)
    usage = RunUsage()
    output = ""
    error: str | None = None
    try:
        async with agent.iter(
            prompt,
            deps=deps,
            usage=usage,
            usage_limits=BUDGET,
            model_settings=settings_for(kernel, spec.profile),
        ) as run:
            async for node in run:
                if Agent.is_model_request_node(node):
                    await asyncio.to_thread(run_store.record_step, kernel, run_id, "model_request")
                elif Agent.is_call_tools_node(node):
                    async with node.stream(run.ctx) as events:
                        async for event in events:
                            if isinstance(event, FunctionToolCallEvent):
                                args = event.part.args
                                shown = args if isinstance(args, str) else json.dumps(args)
                                await asyncio.to_thread(
                                    run_store.record_step, kernel, run_id, "tool_call",
                                    event.part.tool_name, shown, None, event.part.tool_call_id,
                                )  # fmt: skip
                            elif isinstance(event, FunctionToolResultEvent):
                                shown = str(event.part.content)
                                await asyncio.to_thread(
                                    run_store.record_step, kernel, run_id, "tool_result",
                                    event.part.tool_name, shown,
                                    deps.take_full_result(event.part.tool_call_id, shown),
                                    event.part.tool_call_id,
                                )  # fmt: skip
            if run.result is not None:
                output = run.result.output
    except Exception as exc:  # provider or budget failure: record it, never lose the run
        log.exception("automation run %s failed", run_id)
        error = plain_failure(exc)
    status = RunStatus.FAILED if error else RunStatus.SUCCEEDED
    await asyncio.to_thread(
        run_store.finish_run, kernel, run_id, status, error=error, usage=usage, profile=profile,
    )  # fmt: skip
    return HeadlessResult(
        run_id=run_id,
        status=status,
        summary=output.strip()[:MAX_SUMMARY],
        approvals=approvals,
        error=error,
    )
