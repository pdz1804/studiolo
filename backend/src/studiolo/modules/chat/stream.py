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
from contextlib import aclosing
from dataclasses import dataclass, replace
from typing import Any, cast
from uuid import UUID

import anyio
from fastapi import Request
from pydantic import ValidationError
from pydantic_ai import (
    Agent,
    DeferredToolRequests,
    DeferredToolResults,
    FunctionToolCallEvent,
    FunctionToolResultEvent,
)
from pydantic_ai.messages import (
    BaseToolCallPart,
    ModelMessage,
    ModelRequest,
    PartDeltaEvent,
    PartStartEvent,
    TextPart,
    TextPartDelta,
    ToolCallEvent,
    UserPromptPart,
)
from pydantic_ai.models import Model
from pydantic_ai.run import AgentRunResult, AgentRunResultEvent
from pydantic_ai.settings import ModelSettings
from pydantic_ai.ui import NativeEvent
from pydantic_ai.ui.vercel_ai import VercelAIAdapter, VercelAIEventStream
from pydantic_ai.ui.vercel_ai.response_types import (
    BaseChunk,
    DataChunk,
    DoneChunk,
    FinishChunk,
    FinishStepChunk,
    StartChunk,
    StartStepChunk,
)
from pydantic_ai.usage import RunUsage, UsageLimits
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask
from starlette.responses import Response

from studiolo.agents import budget, run_store, specs
from studiolo.agents.ask import ASK_TOOL, answer_for_model
from studiolo.agents.profile_actions import plain_failure
from studiolo.agents.profile_store import build_model, resolve_profile, settings_for
from studiolo.agents.profiles import UNKNOWN_CONTEXT_WINDOW, ModelProfile, known_context_window
from studiolo.agents.runtime import Composed, build_chat_agent, compose
from studiolo.agents.spec_actions import agent_enabled
from studiolo.agents.tool_picker import pick_for_run
from studiolo.agents.tools import RunDeps, Source, granted_actions
from studiolo.contracts.agents import AgentSpec
from studiolo.contracts.budget import BUDGET_ALLOW_LABEL
from studiolo.contracts.chat import (
    ChatQuestion,
    ChatSource,
    ChatStreamStatus,
    QuestionAnswer,
    QuestionAnswerRequest,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Kernel
from studiolo.modules.chat import attached, memory, questions, store, summary
from studiolo.storage.outbox import enqueue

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
    agent: Agent[RunDeps, str | DeferredToolRequests]
    run_id: UUID
    tainted: bool
    summary: tuple[str, int]
    retry_summary: bool
    # What answers this turn, for what only some models can take; None when it is not set up.
    profile: ModelProfile | None = None
    # The question this turn answers with a tool result (no new message from the owner).
    answering: ChatQuestion | None = None
    # The question to settle once this run's answer is saved (an ask or a budget question).
    settling: ChatQuestion | None = None
    # The message a budget question held, sent now that the owner chose to send it.
    replay: str | None = None
    # The button the owner pressed on a budget question, when this turn answers one.
    budget_choice: str | None = None


@dataclass
class BudgetAsked:
    """The send was held at the budget and now asks to send this one or allow the month."""

    question: ChatQuestion


def _keep_text_only(messages: list[ModelMessage]) -> None:
    """Drop anything but text from what the client sent.

    A file reaches the model only through the chat's own files: that is where it is checked
    against the model and where the run is marked untrusted.
    """
    for message in messages:
        if isinstance(message, ModelRequest):
            for part in message.parts:
                if isinstance(part, UserPromptPart) and not isinstance(part.content, str):
                    part.content = " ".join(c for c in part.content if isinstance(c, str))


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
    kernel: Kernel,
    thread_id: UUID,
    agent_override: str | None,
    skill: str | None = None,
    answer: QuestionAnswerRequest | None = None,
    message: str | None = None,
) -> Prepared | BudgetAsked:
    """Check the thread, the agent and its model, then start the run (blocking; run in a thread).

    A thread with a question waiting takes only its answer: the model history ends with the
    unanswered call, and a provider refuses a new message after that. A new message at the
    monthly budget is held in a budget question instead of starting a run.
    """
    with kernel.uow(write=False) as uow:
        thread = store.get_thread(uow.session, thread_id, live_only=True)
        waiting = questions.pending(uow.session, thread_id)
        agent_id = agent_override or thread.agent_id
        record = specs.find(kernel.home, agent_id)
        enabled = agent_enabled(uow.session, agent_id)
        found = None if record.spec is None else resolve_profile(uow.session, record.spec.profile)
    budget_choice: str | None = None
    if answer is not None:
        if waiting is None or waiting.id != answer.question_id:
            raise AppError(ErrorCode.CONFLICT, "that question is not waiting for an answer")
        if waiting.kind == "budget":
            budget_choice = questions.check_budget_answer(waiting, answer)
        else:
            questions.check_answer(waiting, answer)
    spec = record.spec
    if spec is None:
        raise AppError(ErrorCode.INVALID_INPUT, f"the agent '{agent_id}' has a broken file")
    if not spec.chat:
        raise AppError(ErrorCode.INVALID_INPUT, f"'{spec.name}' does not take chat messages")
    if not enabled:
        raise AppError(ErrorCode.CONFLICT, f"'{spec.name}' is turned off: turn it on in Agents")
    composed = compose(kernel, spec, skill)  # a bad /skill fails before any run starts
    model = build_model(kernel, spec.profile, thinking=True)
    # Said last, so a broken agent or model is reported as the cause even to a typed message.
    if answer is None and waiting is not None:
        raise AppError(ErrorCode.CONFLICT, "answer the question above first")

    history: list[ModelMessage] = []
    earlier: list[ChatSource] = []
    saved_summary = ("", 0)
    retry_summary = False

    def still_waiting(session: Session) -> None:
        """Refuse a chat trashed meanwhile, and claim the question: the first answer wins."""
        nonlocal thread, history, earlier, saved_summary, retry_summary
        # Under the run's own write lock: a chat trashed and purged while this turn was being
        # prepared must not get a run, which would outlive it.
        thread = store.get_thread(session, thread_id, live_only=True)
        now = questions.pending(session, thread_id)
        if answer is None and now is not None:
            raise AppError(ErrorCode.CONFLICT, "answer the question above first")
        if answer is not None and (waiting is None or now is None or now.id != waiting.id):
            raise AppError(ErrorCode.CONFLICT, "that question was already answered")
        if (
            answer is None
            and message is not None
            and message.strip()
            and budget.reached(session, run_store.local_now(kernel))
        ):
            raise AppError(ErrorCode.BUDGET_REACHED, "the monthly budget is reached")
        history = store.history(session, thread_id)
        earlier = store.thread_sources(session, thread_id)
        saved_summary = store.saved_summary(session, thread_id)
        retry_summary = summary.retry_needed(session, thread_id)

    profile = None if found is None else found[0]
    while True:
        try:
            run_id = run_store.start_run(
                kernel, trigger="chat", agent_id=spec.id, subject=str(thread_id),
                model_profile=spec.profile, profile=profile, exclusive=True, check=still_waiting,
            )  # fmt: skip
            break
        except AppError as exc:
            if exc.code is not ErrorCode.BUDGET_REACHED:
                raise
            with kernel.uow() as uow:
                store.get_thread(uow.session, thread_id, live_only=True)
                if questions.pending(uow.session, thread_id) is not None:
                    raise AppError(ErrorCode.CONFLICT, "answer the question above first") from exc
                if budget.reached(uow.session, run_store.local_now(kernel)):
                    held = questions.add_budget(uow.session, thread_id, message or "")
                    enqueue(uow.session, "chat.thread_changed", {"thread_id": str(thread_id)})
                else:
                    held = None
            if held is None:
                continue
            kernel.bus.relay()
            return BudgetAsked(question=held)
    deps = RunDeps(kernel=kernel, spec=spec, run_id=run_id, tainted=thread.tainted)
    deps.skills = composed.open_skills
    deps.sources = {s.n: Source(s.note_id, s.title) for s in earlier}  # [1] keeps its meaning
    deps.on_taint = lambda: store.mark_tainted(kernel, thread_id)

    def note_step(kind: str, name: str | None, detail: str | None) -> None:
        run_store.record_step(kernel, run_id, kind, name, detail)

    deps.on_step = note_step
    if skill is not None:
        run_store.record_step(kernel, run_id, "skill", skill, ", ".join(composed.withheld_actions))
    agent = build_chat_agent(model, spec, composed)
    answered = waiting if answer is not None else None
    answering = answered if answered is not None and answered.kind != "budget" else None
    replay = (
        None if answered is None or answered.kind != "budget"
        else (answered.pending_text or "")
    )  # fmt: skip
    return Prepared(
        spec=spec, model=model, settings=settings_for(kernel, spec.profile), history=history,
        deps=deps, composed=composed, agent=agent, run_id=run_id, tainted=thread.tainted,
        summary=saved_summary, retry_summary=retry_summary,
        answering=answering, settling=answered, replay=replay, budget_choice=budget_choice,
        profile=profile,
    )  # fmt: skip


class _Recorder:
    """Passes events through untouched while saving tool steps to the run log.

    A run's status is set once, by whichever of these comes first: the answer saved
    (`succeeded`), the model or a tool raising (`failed`), the answer failing to save (`failed`),
    or the browser leaving or the task being cancelled (`stopped`).
    """

    def __init__(
        self,
        kernel: Kernel,
        run_id: UUID,
        deps: RunDeps | None = None,
        profile: ModelProfile | None = None,
    ) -> None:
        self.kernel = kernel
        self.run_id = run_id
        self.deps = deps
        self.profile = profile
        self.finished = False
        # Filled in by the run as each model answer completes, so a run that ends early still
        # reports what it used. Passed to `run_stream_native(usage=...)`.
        self.usage = RunUsage()
        self.last_input: Callable[[], int | None] = lambda: None

    def finish(
        self, status: RunStatus, error: str | None = None, usage: RunUsage | None = None
    ) -> None:
        """Close the run once, whichever way it ended."""
        if self.finished:
            return
        self.finished = True
        run_store.finish_run(
            self.kernel, self.run_id, status, error=error,
            last_request_input_tokens=self.last_input(), usage=usage or self.usage,
            profile=self.profile,
        )  # fmt: skip

    async def complete(self, save: Callable[[], None], usage: RunUsage) -> None:
        """Save the answer and close the run as succeeded, in one step a Stop cannot cut in two.

        The browser leaving while this runs does not undo a saved answer, so the save and the
        status go together under a cancellation shield. If the save fails the run is `failed`.
        """

        def save_and_close() -> None:
            save()
            self.finish(RunStatus.SUCCEEDED, None, usage)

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
                if isinstance(event, FunctionToolResultEvent) and event.part.tool_name == ASK_TOOL:
                    # The answer to a question that an earlier message of the screen asked: this
                    # new message holds no such tool call, and the browser would refuse the result.
                    continue
                if isinstance(event, FunctionToolCallEvent) and event.part.tool_name == ASK_TOOL:
                    pass  # a question is recorded as a question step, not as a tool call
                elif isinstance(event, FunctionToolCallEvent):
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


def _payload_text(payload: dict[str, Any]) -> str:
    """Return the text of the newest user message in a raw Vercel AI request body."""
    messages = payload.get("messages")
    if not isinstance(messages, list):
        return ""
    for item in reversed(cast("list[object]", messages)):
        if not isinstance(item, dict):
            continue
        message = cast("dict[str, Any]", item)
        if message.get("role") != "user":
            continue
        parts = message.get("parts")
        if isinstance(parts, list):
            texts: list[str] = []
            for part in cast("list[object]", parts):
                if not isinstance(part, dict):
                    continue
                data = cast("dict[str, Any]", part)
                if data.get("type") == "text" and isinstance(data.get("text"), str):
                    texts.append(str(data["text"]))
            return "".join(texts)
        content = message.get("content")
        if isinstance(content, str):
            return content
    return ""


async def _request_turn(request: Request) -> tuple[QuestionAnswerRequest | None, str]:
    """Return the owner's answer, if any, and the new message text in this request body."""
    try:
        payload = await request.json()
    except ValueError:
        return None, ""  # not JSON: the adapter below refuses the request in its own words
    if not isinstance(payload, dict):
        return None, ""
    data = cast("dict[str, Any]", payload)
    raw = data.get("answer")
    if raw is None:
        return None, _payload_text(data)
    try:
        return QuestionAnswerRequest.model_validate(raw), ""
    except ValidationError as exc:
        raise AppError(ErrorCode.INVALID_INPUT, "that answer could not be read") from exc


def _budget_asked_response() -> Response:
    """Return a finished, wordless Vercel AI stream: the budget question is the answer."""
    chunks: list[BaseChunk] = [
        StartChunk(),
        StartStepChunk(),
        FinishStepChunk(),
        FinishChunk(finish_reason="stop"),
        DoneChunk(),
    ]
    body = "".join(f"data: {chunk.encode(SDK_VERSION)}\n\n" for chunk in chunks)
    return Response(body, media_type="text/event-stream", headers=STREAM_HEADERS)


def _asked_question(output: DeferredToolRequests) -> tuple[str, dict[str, Any]]:
    """Return the one question a run stopped on: the call id and the question as it was kept."""
    asked = [
        call for call in output.calls
        if call.tool_name == ASK_TOOL and output.kind(call.tool_call_id) == "question"
    ]  # fmt: skip
    if len(asked) != 1 or output.approvals or len(output.calls) != 1:
        raise AppError(ErrorCode.INTERNAL, "the run stopped on something other than one question")
    return asked[0].tool_call_id, output.metadata[asked[0].tool_call_id]


class _ChatEventStream(VercelAIEventStream[RunDeps, str | DeferredToolRequests]):
    """Render transient chat status using the same SSE stream as the model events."""

    async def handle_event(self, event: NativeEvent | ChatStreamStatus) -> AsyncIterator[BaseChunk]:
        if isinstance(event, ChatStreamStatus):
            yield DataChunk(type="data-chat-status", data=event.model_dump(), transient=True)
        else:
            async for chunk in super().handle_event(event):
                yield chunk


class _ChatAdapter(VercelAIAdapter[RunDeps, str | DeferredToolRequests]):
    """Add chat status events at the Vercel protocol boundary."""

    def build_event_stream(self) -> _ChatEventStream:
        return _ChatEventStream(
            self.run_input, accept=self.accept, sdk_version=self.sdk_version,
            server_message_id=self.server_message_id,
            manage_system_prompt=self.manage_system_prompt,
        )  # fmt: skip


async def _with_compaction(
    context: summary.Context,
    summarizer: summary.Summarizer,
    native: Callable[[], AsyncGenerator[NativeEvent, None]],
) -> AsyncGenerator[NativeEvent, None]:
    """Retry context refusals only while the run has emitted neither text nor a tool call."""
    started = tried_summary = False
    fallbacks = 0
    while True:
        context.sent = False
        try:
            async with aclosing(native()) as events:
                async for event in events:
                    started = (
                        started
                        or isinstance(event, ToolCallEvent)
                        or (
                            isinstance(event, PartStartEvent)
                            and (
                                isinstance(event.part, BaseToolCallPart)
                                or (isinstance(event.part, TextPart) and bool(event.part.content))
                            )
                        )
                        or (
                            isinstance(event, PartDeltaEvent)
                            and isinstance(event.delta, TextPartDelta)
                            and bool(event.delta.content_delta)
                        )
                    )
                    yield event
            return
        except Exception as exc:
            preflight = isinstance(exc, summary.NeedsCompactionError)
            if started or context.waiting or not (preflight or summary.context_refused(exc)):
                raise
            candidates = context.candidates()
            if not candidates and not context.value:
                raise

            # The framework's vocabulary ends at NativeEvent. Our event stream also accepts
            # these two transient status frames; they never enter the agent or its history.
            yield cast(NativeEvent, ChatStreamStatus(phase="compacting"))
            if candidates and not tried_summary:
                cut = context.target(candidates, aggressive=not preflight)
                value = await replace(summarizer, window=context.window).compact(
                    context.history, context.value, context.cut, cut,
                )  # fmt: skip
                tried_summary = True
                context.retry_summary = False
                if value is not None:
                    context.value, context.cut = value, cut
                    yield cast(NativeEvent, ChatStreamStatus(phase="answering"))
                    continue
            # Keep this projection only for the current turn. The full prefix remains available
            # for another summary, including after a restart.
            if candidates:
                context.cut = (
                    candidates[-1] if fallbacks else context.target(candidates, aggressive=True)
                )
            context.value = ""
            context.omitted = True
            fallbacks += 1
            yield cast(NativeEvent, ChatStreamStatus(phase="answering"))


async def chat_response(
    request: Request,
    kernel: Kernel,
    thread_id: UUID,
    agent_override: str | None,
    skill: str | None = None,
) -> Response:
    """Answer one chat turn as a Vercel AI SSE stream (real streaming, no buffering).

    `skill` is the `/skill` the owner picked for this message; it only chooses which instructions
    and grants the run starts with. A turn that carries `answer` is the owner answering the
    question the assistant asked: it resumes that run instead of adding a message.
    """
    answer, message_text = await _request_turn(request)
    prepared = await asyncio.to_thread(
        prepare, kernel, thread_id, agent_override, skill, answer, message_text
    )
    if isinstance(prepared, BudgetAsked):
        return _budget_asked_response()
    recorder = _Recorder(kernel, prepared.run_id, prepared.deps, prepared.profile)
    try:
        adapter = await _ChatAdapter.from_request(
            request, agent=prepared.agent, sdk_version=SDK_VERSION, manage_message_history="server"
        )
    except ValidationError as exc:
        recorder.finish(RunStatus.FAILED, error="the request was not a chat message")
        raise AppError(ErrorCode.INVALID_INPUT, "that is not a valid chat request") from exc
    except Exception:
        recorder.finish(RunStatus.FAILED, error="the request could not be read")
        raise
    _keep_text_only(adapter.messages)
    results: DeferredToolResults | None = None
    if answer is not None and prepared.answering is not None:
        question = answer_for_model(answer)
        results = DeferredToolResults(calls={prepared.answering.call_id: question})
    else:
        question = prepared.replay if prepared.replay is not None else _user_text(adapter.messages)
        if not question.strip():
            recorder.finish(RunStatus.FAILED, error="empty message")
            raise AppError(ErrorCode.INVALID_INPUT, "write a message first")
        if prepared.replay is None:
            try:
                await asyncio.to_thread(
                    store.add_message, kernel, thread_id, role="user", body=question,
                    agent_id=prepared.spec.id, set_agent=True,
                )  # fmt: skip
            except Exception:
                log.exception("could not save the message of run %s", prepared.run_id)
                recorder.finish(RunStatus.FAILED, error="Your message could not be saved.")
                raise

    reads_files = attached.READ_ACTION in prepared.composed.granted
    left_out_by_skill = (
        skill is not None
        and not reads_files
        and attached.READ_ACTION in granted_actions(kernel.registry, prepared.spec)
    )
    try:
        files = await asyncio.to_thread(
            attached.load, kernel, thread_id, prepared.profile,
            reads_files=reads_files, left_out_by_skill=left_out_by_skill,
        )  # fmt: skip
        if files.images:
            # Before the model can see one: what it then asks to change is marked untrusted.
            await asyncio.to_thread(prepared.deps.taint)
    except Exception:
        log.exception("could not attach the files of run %s", prepared.run_id)
        recorder.finish(RunStatus.FAILED, error="The chat's files could not be opened.")
        raise

    try:
        remembered = await asyncio.to_thread(memory.for_turn, kernel, thread_id)
    except Exception:
        log.exception("could not load the memory for run %s", prepared.run_id)
        recorder.finish(RunStatus.FAILED, error="Remembered facts could not be loaded.")
        raise

    picks = await asyncio.to_thread(
        pick_for_run, kernel, prepared.composed.granted, prepared.composed.open_skills, question,
        prepared.history,
    )  # fmt: skip
    if picks is not None and files.listing and reads_files:
        # A chat with files can always open them, whatever this message is about.
        picks = replace(picks, tools=picks.tools | {attached.READ_ACTION})
    prepared.deps.picks = picks
    known_window = known_context_window(prepared.profile)
    window = known_window or UNKNOWN_CONTEXT_WINDOW
    previous, cut = prepared.summary
    context = summary.Context(
        prepared.history, previous, cut, window, known_window is None,
        prepared.answering is not None,
        prepared.retry_summary,
    )  # fmt: skip
    summarizer = summary.Summarizer(
        kernel, thread_id, prepared.spec.id, prepared.spec.profile, prepared.model, window,
        prepared.profile,
    )  # fmt: skip
    recorder.last_input = lambda: context.last_input
    background: tuple[list[ModelMessage], int] | None = None

    async def on_complete(result: AgentRunResult[str | DeferredToolRequests]) -> None:
        nonlocal background
        output = result.output
        asked = _asked_question(output) if isinstance(output, DeferredToolRequests) else None
        answered = prepared.settling
        text = result.response.text or "" if asked is not None else str(output)
        used = cited_numbers(text)
        sources = [
            ChatSource(n=n, note_id=s.note_id, title=s.title)
            for n, s in sorted(prepared.deps.sources.items())
            if n in used
        ]

        history = memory.without_instructions(result.all_messages(), remembered)

        def save() -> None:
            def together(session: Session) -> None:
                if answered is not None and answer is not None:
                    questions.settle(
                        session,
                        answered.id,
                        QuestionAnswer(**answer.model_dump(exclude={"question_id"})),
                    )
                if prepared.budget_choice == BUDGET_ALLOW_LABEL:
                    local = run_store.local_now(kernel)
                    if budget.reached(session, local):
                        budget.set_allowance(session, local, True)
                        state = budget.status(session, local)
                        enqueue(
                            session, budget.BUDGET_EVENT,
                            {"allowed": state.allowed, "level": state.level},
                        )  # fmt: skip
                if asked is not None:
                    call_id, kept = asked
                    questions.add(
                        session,
                        thread_id,
                        prepared.run_id,
                        call_id,
                        kept["question"],
                        kept["style"],
                        kept["options"],
                    )

            if asked is not None:
                run_store.record_step(kernel, prepared.run_id, "question", asked[1]["question"])
            store.add_message(
                kernel, thread_id, role="assistant", body=text,
                agent_id=prepared.spec.id, run_id=prepared.run_id, sources=sources,
                new_history=history, replay=prepared.replay,
                also=together,
            )  # fmt: skip

        await recorder.complete(save, result.usage)
        if (
            asked is None
            and not context.omitted
            and (
                (context.last_input or context.request_size) + result.response.usage.output_tokens
                > summary.compact_at(context.window)
            )
        ):
            cuts = [point for point in summary.whole_turn_cuts(history) if point > context.cut]
            if cuts:
                # Leave at least the latest whole turn verbatim when there is an older one to fold.
                background = history, cuts[-2] if len(cuts) > 1 else cuts[-1]

    async def compact_after_answer() -> None:
        if background is not None:
            history, point = background
            await replace(summarizer, window=context.window).compact(
                history, context.value, context.cut, point,
            )  # fmt: skip

    async def native() -> AsyncGenerator[NativeEvent, None]:
        history = prepared.history
        if prepared.replay is not None:
            history = [*history, ModelRequest(parts=[UserPromptPart(prepared.replay)])]
        stream = adapter.run_stream_native(
            message_history=history, deps=prepared.deps, model=prepared.model,
            model_settings=prepared.settings, usage_limits=BUDGET, usage=recorder.usage,
            deferred_tool_results=results,
            instructions=[summary.SUMMARY_AS_DATA, *[b for b in (files.listing, remembered) if b]],
            capabilities=[*([attached.ShowImages(files.images)] if files.images else []), context],
        )  # fmt: skip
        async with aclosing(cast(AsyncGenerator[NativeEvent, None], stream)):
            async for event in stream:
                yield event

    async def recorded() -> AsyncGenerator[NativeEvent, None]:
        async with (
            aclosing(_with_compaction(context, summarizer, native)) as attempts,
            aclosing(recorder.watch(attempts)) as watched,
        ):
            async for event in watched:
                yield event

    events = adapter.transform_stream(recorded(), on_complete=on_complete)
    response = adapter.streaming_response(events)
    response.background = BackgroundTask(compact_after_answer)
    response.headers.update(STREAM_HEADERS)
    return response
