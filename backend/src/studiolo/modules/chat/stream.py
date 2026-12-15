"""Chat streaming: one agent run whose events go straight to the browser as they happen.

The path is `run_stream_native()` -> a thin recorder -> `transform_stream()` -> SSE. Nothing on it
collects the answer first (ADR 0003). The recorder writes each tool call to the run log while the
run is going; the final answer, its cited notes and the model history are saved when it completes.

The client sends only its new turn. The model history lives in the thread, so a page reload or a
forged client message cannot rewrite what the agent "remembers".
"""

import asyncio
import logging
import re
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from dataclasses import dataclass
from uuid import UUID

import anyio
from fastapi import Request
from pydantic import ValidationError
from pydantic_ai import Agent, FunctionToolCallEvent, FunctionToolResultEvent
from pydantic_ai.messages import ModelMessage, ModelRequest, UserPromptPart
from pydantic_ai.models import Model
from pydantic_ai.run import AgentRunResult, AgentRunResultEvent
from pydantic_ai.settings import ModelSettings
from pydantic_ai.ui import NativeEvent
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.usage import RunUsage, UsageLimits
from starlette.responses import Response

from studiolo.agents import run_store, specs
from studiolo.agents.profile_actions import plain_failure
from studiolo.agents.profile_store import build_model, settings_for
from studiolo.agents.runtime import Composed, build_agent, compose
from studiolo.agents.spec_actions import agent_enabled
from studiolo.agents.tool_picker import pick_for_run
from studiolo.agents.tools import RunDeps, Source
from studiolo.contracts.agents import AgentSpec
from studiolo.contracts.chat import ChatSource
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Kernel
from studiolo.modules.chat import store

log = logging.getLogger(__name__)
# One answer needs a few model requests and a few tool calls; this stops loops.
BUDGET = UsageLimits(request_limit=12, tool_calls_limit=10)
SDK_VERSION = 7  # the AI SDK major the frontend uses (v7 speaks the v6 stream protocol)
STREAM_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
_CITATION = re.compile(r"\[([\d,\s]+)\]")


def cited_numbers(answer: str) -> set[int]:
    """Return the citation numbers an answer uses ("[1]" gives 1, "[1, 3]" gives 1 and 3)."""
    found: set[int] = set()
    for group in _CITATION.findall(answer):
        found.update(int(n) for n in re.findall(r"\d+", group))
    return found


@dataclass
class Prepared:
    """Everything one run needs, resolved before the stream starts."""

    spec: AgentSpec
    model: Model
    settings: ModelSettings | None
    history: list[ModelMessage]
    deps: RunDeps
    composed: Composed
    agent: Agent[RunDeps, str]
    run_id: UUID
    tainted: bool


def _user_text(messages: list[ModelMessage]) -> str:
    """Text of the newest user turn in the messages the client sent."""
    for message in reversed(messages):
        if isinstance(message, ModelRequest):
            for part in reversed(message.parts):
                if isinstance(part, UserPromptPart):
                    content = part.content
                    return (
                        content
                        if isinstance(content, str)
                        else " ".join(c for c in content if isinstance(c, str))
                    )
    return ""


def prepare(
    kernel: Kernel, thread_id: UUID, agent_override: str | None, skill: str | None = None
) -> Prepared:
    """Check the thread, the agent and its model, then start the run (blocking; run in a thread)."""
    with kernel.uow(write=False) as uow:
        thread = store.get_thread(uow.session, thread_id, live_only=True)
        history = store.history(uow.session, thread_id)
        earlier = store.thread_sources(uow.session, thread_id)
        agent_id = agent_override or thread.agent_id
        record = specs.find(kernel.home, agent_id)
        enabled = agent_enabled(uow.session, agent_id)
    spec = record.spec
    if spec is None:
        raise AppError(ErrorCode.INVALID_INPUT, f"the agent '{agent_id}' has a broken file")
    if not spec.chat:
        raise AppError(ErrorCode.INVALID_INPUT, f"'{spec.name}' does not take chat messages")
    if not enabled:
        raise AppError(ErrorCode.CONFLICT, f"'{spec.name}' is turned off: turn it on in Agents")
    composed = compose(kernel, spec, skill)  # a bad /skill fails before any run starts
    model = build_model(kernel, spec.profile, thinking=True)
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id=spec.id, subject=str(thread_id),
        model_profile=spec.profile, exclusive=True,
    )  # fmt: skip
    deps = RunDeps(kernel=kernel, spec=spec, run_id=run_id, tainted=thread.tainted)
    deps.skills = composed.open_skills
    deps.sources = {s.n: Source(s.note_id, s.title) for s in earlier}  # [1] keeps its meaning
    deps.on_taint = lambda: store.mark_tainted(kernel, thread_id)

    def note_step(kind: str, name: str | None, detail: str | None) -> None:
        run_store.record_step(kernel, run_id, kind, name, detail)

    deps.on_step = note_step
    if skill is not None:
        run_store.record_step(kernel, run_id, "skill", skill, ", ".join(composed.withheld_actions))
    agent = build_agent(model, spec, composed)
    return Prepared(
        spec=spec, model=model, settings=settings_for(kernel, spec.profile), history=history,
        deps=deps, composed=composed, agent=agent, run_id=run_id, tainted=thread.tainted,
    )  # fmt: skip


class _Recorder:
    """Passes events through untouched while saving tool steps to the run log.

    A run's status is set once, by whichever of these comes first: the answer saved
    (`succeeded`), the model or a tool raising (`failed`), the answer failing to save (`failed`),
    or the browser leaving or the task being cancelled (`stopped`).
    """

    def __init__(self, kernel: Kernel, run_id: UUID, deps: RunDeps | None = None) -> None:
        self.kernel = kernel
        self.run_id = run_id
        self.deps = deps
        self.finished = False
        # Filled in by the run as each model answer completes, so a run that ends early still
        # reports what it used. Passed to `run_stream_native(usage=...)`.
        self.usage = RunUsage()

    def finish(
        self, status: RunStatus, error: str | None = None, usage: tuple[int, int] | None = None
    ) -> None:
        """Close the run once, whichever way it ended."""
        if self.finished:
            return
        self.finished = True
        tokens = usage or (self.usage.input_tokens, self.usage.output_tokens)
        run_store.finish_run(
            self.kernel, self.run_id, status, error=error, input_tokens=tokens[0],
            output_tokens=tokens[1],
        )  # fmt: skip

    async def complete(self, save: Callable[[], None], usage: RunUsage) -> None:
        """Save the answer and close the run as succeeded, in one step a Stop cannot cut in two.

        The browser leaving while this runs does not undo a saved answer, so the save and the
        status go together under a cancellation shield. If the save fails the run is `failed`.
        """

        def save_and_close() -> None:
            save()
            self.finish(RunStatus.SUCCEEDED, None, (usage.input_tokens, usage.output_tokens))

        try:
            with anyio.CancelScope(shield=True):
                await asyncio.to_thread(save_and_close)
        except Exception as exc:
            log.exception("could not save the answer of run %s", self.run_id)
            self.finish(RunStatus.FAILED, error=plain_failure(exc))
            raise

    async def watch(self, events: AsyncIterator[NativeEvent]) -> AsyncGenerator[NativeEvent, None]:
        """Yield every event as it arrives; note tool calls and results in the run log."""
        try:
            async for event in events:
                if isinstance(event, FunctionToolCallEvent):
                    args = event.part.args
                    shown = args if isinstance(args, str) else str(args)
                    await asyncio.to_thread(
                        run_store.record_step, self.kernel, self.run_id, "tool_call",
                        event.part.tool_name, shown, None, event.part.tool_call_id,
                    )  # fmt: skip
                elif isinstance(event, FunctionToolResultEvent):
                    shown = str(event.part.content)
                    whole = (
                        shown if self.deps is None
                        else self.deps.take_full_result(event.part.tool_call_id, shown)
                    )  # fmt: skip
                    await asyncio.to_thread(
                        run_store.record_step, self.kernel, self.run_id, "tool_result",
                        event.part.tool_name, shown, whole, event.part.tool_call_id,
                    )  # fmt: skip
                elif isinstance(event, AgentRunResultEvent):
                    pass  # on_complete saves the answer; nothing to forward specially
                yield event
        except Exception as exc:  # the adapter turns it into an error event for the client
            log.exception("chat run %s failed", self.run_id)  # the raw detail stays here
            plain = plain_failure(exc)
            self.finish(RunStatus.FAILED, error=plain)
            raise AppError(ErrorCode.INTERNAL, plain) from exc
        finally:
            # The browser leaving (its Stop) or a cancelled task lands here without an exception to
            # catch. A run already closed (answer saved, or failed) keeps its status.
            self.finish(RunStatus.STOPPED)


async def chat_response(
    request: Request,
    kernel: Kernel,
    thread_id: UUID,
    agent_override: str | None,
    skill: str | None = None,
) -> Response:
    """Answer one chat turn as a Vercel AI SSE stream (real streaming, no buffering).

    `skill` is the `/skill` the owner picked for this message; it only chooses which instructions
    and grants the run starts with.
    """
    prepared = await asyncio.to_thread(prepare, kernel, thread_id, agent_override, skill)
    recorder = _Recorder(kernel, prepared.run_id, prepared.deps)
    try:
        adapter = await VercelAIAdapter[RunDeps, str].from_request(
            request, agent=prepared.agent, sdk_version=SDK_VERSION, manage_message_history="server"
        )
    except ValidationError as exc:
        recorder.finish(RunStatus.FAILED, error="the request was not a chat message")
        raise AppError(ErrorCode.INVALID_INPUT, "that is not a valid chat request") from exc
    except Exception:
        recorder.finish(RunStatus.FAILED, error="the request could not be read")
        raise
    question = _user_text(adapter.messages)
    if not question.strip():
        recorder.finish(RunStatus.FAILED, error="empty message")
        raise AppError(ErrorCode.INVALID_INPUT, "write a message first")
    try:
        await asyncio.to_thread(
            store.add_message, kernel, thread_id, role="user", body=question,
            agent_id=prepared.spec.id, set_agent=True,
        )  # fmt: skip
    except Exception:
        log.exception("could not save the message of run %s", prepared.run_id)
        recorder.finish(RunStatus.FAILED, error="Your message could not be saved.")
        raise

    prepared.deps.picks = await asyncio.to_thread(
        pick_for_run, kernel, prepared.composed.granted, prepared.composed.open_skills, question,
        prepared.history,
    )  # fmt: skip

    async def on_complete(result: AgentRunResult[str]) -> None:
        used = cited_numbers(result.output)
        sources = [
            ChatSource(n=n, note_id=s.note_id, title=s.title)
            for n, s in sorted(prepared.deps.sources.items())
            if n in used
        ]

        def save() -> None:
            store.add_message(
                kernel, thread_id, role="assistant", body=result.output,
                agent_id=prepared.spec.id, run_id=prepared.run_id, sources=sources,
                new_history=result.all_messages(),
            )  # fmt: skip

        await recorder.complete(save, result.usage)

    native = adapter.run_stream_native(
        message_history=prepared.history, deps=prepared.deps, model=prepared.model,
        model_settings=prepared.settings, usage_limits=BUDGET, usage=recorder.usage,
    )  # fmt: skip
    events = adapter.transform_stream(recorder.watch(native), on_complete=on_complete)
    response = adapter.streaming_response(events)
    response.headers.update(STREAM_HEADERS)
    return response
