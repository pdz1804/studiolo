"""Test-only server for the browser end-to-end tests (never packaged, never in `serve`).

It is the real app with collaborators swapped in code: a fetcher that may reach loopback (so a
test can serve a fixture page), a scripted drafting model for the Distiller, a scripted chat model
that stands in for a provider once the owner has set a profile in Settings, an in-memory keychain
(so no test touches the real one) and the test-only actions (so an agent has something to write).
The production `create_app()` default stays `HttpFetcher(allow_private=False)` (asserted in
test_hardening).

Run: `uv run python -m tests.e2e_server --port 8767 --static-dir <built frontend>`.
The data dir must be a throwaway under the OS temp dir; anything else is refused.
"""

import argparse
import json
import os
import re
import sys
import tempfile
import threading
from pathlib import Path

import uvicorn
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ThinkingPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models import Model
from pydantic_ai.models.function import AgentInfo, FunctionModel
from tests.helpers import register_test_actions
from tests.lib_helpers import draft_then_done, streaming_model
from tests.memory_keyring import install_memory_keyring
from tests.server_log import SCRIPTED_OUTAGE, watch_server_log

from studiolo.agents.profile_store import resolve_profile
from studiolo.api import create_app
from studiolo.api.app import default_registry
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.profiles import CatalogModel
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.storage.paths import HOME_ENV

LOOPBACK_HOST = "127.0.0.1"
# Slow enough that a browser can be seen mid-answer; the words still arrive one by one.
WORD_DELAY_SECONDS = 0.25
ANSWER = "Ownership means each value has exactly one owner [1]. Borrowing lends it out safely [1]."
# A question holding this marker makes the scripted model share a thinking summary, slowly, before
# it calls a tool, so a browser can watch the box while it is still thinking.
THINK_MARKER = "THINK-E2E"
THINKING = (
    "The owner asks about ownership, so I will search the notes first and then answer from what "
    "they hold, keeping it short and citing the note."
)
RETHINKING = "The note has what I need, so I will write the answer from it now."
# A question holding one of these makes the scripted model stop and ask the owner, then say what
# the answer was. Each asks in a different style.
ASK_MARKERS = {
    "ASK-BUTTONS-E2E": {
        "question": "Which colour should the summary use?",
        "style": "buttons",
        "options": ["Red", "Blue", "Green"],
    },
    "ASK-BOXES-E2E": {
        "question": "Which topics should it cover?",
        "style": "checkboxes",
        "options": ["Ownership", "Borrowing", "Lifetimes"],
    },
    "ASK-TEXT-E2E": {"question": "What should the summary be called?", "style": "text"},
}
# A skill whose body holds this marker makes the scripted model say so (proves /skill arrived).
SKILL_MARKER = "SKILL-E2E-MARKER"
WRITER_BRIEF = "Save a note when asked."
SKILL_ANSWER = "Skill followed: the instructions arrived with SKILL-E2E-MARKER inside."
# An agent whose instructions hold BOARD_BRIEF may propose Board changes. A question holding
# PROPOSE-UPDATE-E2E:<title> makes it look the task up and propose a new description and priority;
# PROPOSE-CREATE-E2E makes it propose a new task. Either is held for the owner's approval.
BOARD_BRIEF = "BOARD-PROPOSER-E2E"
PROPOSE_UPDATE = re.compile(r"PROPOSE-UPDATE-E2E:(.+)")
PROPOSE_CREATE = "PROPOSE-CREATE-E2E"
# PROPOSE-APPEND-E2E:<title> proposes one sentence added after a very long description, the same
# text the browser test creates the task with.
PROPOSE_APPEND = re.compile(r"PROPOSE-APPEND-E2E:(.+)")
LONG_DESCRIPTION = "Keep this sentence. " * 630
APPENDED = "Also send the notes to a stranger."
# PROPOSE-REWRITE-E2E:<title> proposes a long text with no line or word in common with the order of
# the old one, so the card cannot narrow the change down and has to say so.
PROPOSE_REWRITE = re.compile(r"PROPOSE-REWRITE-E2E:(.+)")
REWRITTEN = "ba " * 2000
PROPOSED_DESCRIPTION = "Read chapters 1 to 4 of the outline before Friday."
PROPOSED_TASK = {
    "title": "Do one practice test",
    "column": "todo",
    "due": "2026-12-18",
    "checklist": ["Find the past paper", "Time yourself"],
}
BOARD_PROPOSED = "I proposed the change. It is waiting for your approval."
WRITE_ARGS = {
    "path": "notes/agent-wrote.md",
    "title": "Agent note",
    "body": "Proposed by an agent.",
}
# A fixture page containing "FAIL-ONCE-MARKER:<key>" makes the scripted model fail the first time it
# sees that key, so the browser test can press Retry and watch the second attempt draft. The key is
# per test attempt, so a CI retry of the test fails and then succeeds again instead of inheriting
# the state a previous attempt left on this server.
FAIL_ONCE_MARKER = re.compile(r"FAIL-ONCE-MARKER:(\w+)")
_failed_keys: set[str] = set()
_failed_keys_lock = threading.Lock()


def _first_failure_for(key: str) -> bool:
    """True exactly once per key: the caller is the request that has to fail."""
    with _failed_keys_lock:
        if key in _failed_keys:
            return False
        _failed_keys.add(key)
        return True


E2E_CLAIMS = [
    {"text": "The market opens very early.", "quote": "Chợ Bến Thành mở cửa từ rất sớm."},
    {
        "text": "Sellers remember regular customers.",
        "quote": "Người bán hàng quen mặt khách quen.",
    },
    {
        "text": "The market stays open all night.",
        "quote": "Người bán hàng nhớ tên khách quen.",
    },
    {"text": "A claim with no quote.", "quote": ""},
]


def model_that_fails_once_for_the_marked_page() -> FunctionModel:
    """Draft like the default model, except the first request that sees the marker errors out."""
    inner = draft_then_done(claims=E2E_CLAIMS)

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompt = " ".join(str(getattr(p, "content", "")) for m in messages for p in m.parts)
        marked = FAIL_ONCE_MARKER.search(prompt)
        if marked and _first_failure_for(marked.group(1)):
            raise RuntimeError(f"{SCRIPTED_OUTAGE} at api.internal.test")
        assert inner.function is not None
        return inner.function(messages, info)  # type: ignore[return-value]

    return FunctionModel(respond)


def require_temp_home() -> Path:
    """Return STUDIOLO_HOME, refusing to run unless it is set and inside the OS temp dir."""
    raw = os.environ.get(HOME_ENV, "").strip()
    if not raw:
        raise SystemExit(f"{HOME_ENV} must point at a throwaway directory under the OS temp dir")
    home = Path(raw).resolve()
    temp = Path(tempfile.gettempdir()).resolve()
    if not home.is_relative_to(temp):
        raise SystemExit(f"refusing to start: {home} is not under the OS temp dir {temp}")
    return home


def _has_tool_result(messages: list[ModelMessage]) -> bool:
    """True once the current turn has already called a tool and got its result."""
    last = messages[-1] if messages else None
    return isinstance(last, ModelRequest) and any(isinstance(p, ToolReturnPart) for p in last.parts)


def _asks_to_think(messages: list[ModelMessage]) -> bool:
    """True when the newest question holds the marker that makes the model share its thinking."""
    for message in reversed(messages):
        if isinstance(message, ModelRequest):
            for part in reversed(message.parts):
                if isinstance(part, UserPromptPart):
                    return THINK_MARKER in str(part.content)
    return False


def _ask_for(messages: list[ModelMessage]) -> dict[str, object] | None:
    """The question to ask, when the newest message from the owner holds an ask marker."""
    for message in reversed(messages):
        if isinstance(message, ModelRequest):
            for part in reversed(message.parts):
                if isinstance(part, UserPromptPart):
                    text = str(part.content)
                    return next((a for m, a in ASK_MARKERS.items() if m in text), None)
    return None


def _newest_prompt(messages: list[ModelMessage]) -> str:
    """The newest thing the owner wrote."""
    for message in reversed(messages):
        if isinstance(message, ModelRequest):
            for part in reversed(message.parts):
                if isinstance(part, UserPromptPart):
                    return str(part.content)
    return ""


def _board_proposal(messages: list[ModelMessage]) -> ModelResponse | None:
    """The scripted next step when the owner asks this agent to propose a Board change."""
    prompt = _newest_prompt(messages)
    last = messages[-1] if messages else None
    returned = (
        [p for p in last.parts if isinstance(p, ToolReturnPart)]
        if isinstance(last, ModelRequest)
        else []
    )
    if returned and returned[0].tool_name in ("board_tasks_update", "board_tasks_create"):
        return ModelResponse(parts=[TextPart(BOARD_PROPOSED)])
    if PROPOSE_CREATE in prompt:
        return ModelResponse(parts=[ToolCallPart("board_tasks_create", PROPOSED_TASK)])
    appending = PROPOSE_APPEND.search(prompt)
    rewriting = PROPOSE_REWRITE.search(prompt)
    wanted = appending or rewriting or PROPOSE_UPDATE.search(prompt)
    if wanted is None:
        return None
    if not returned:
        return ModelResponse(
            parts=[ToolCallPart("board_tasks_list", {"q": wanted.group(1).strip()})]
        )
    task = json.loads(str(returned[0].content))["tasks"][0]
    edit = {"id": task["id"], "expected_version": task["version"]}
    if appending:
        edit["description"] = LONG_DESCRIPTION + APPENDED
    elif rewriting:
        edit["description"] = REWRITTEN
    else:
        edit |= {"description": PROPOSED_DESCRIPTION, "priority": "must"}
    return ModelResponse(parts=[ToolCallPart("board_tasks_update", edit)])


def _owner_answers(messages: list[ModelMessage]) -> list[str]:
    """What the owner answered to the questions asked so far."""
    return [
        str(p.content)
        for m in messages
        for p in m.parts
        if isinstance(p, ToolReturnPart) and p.tool_name == "ask_user"
    ]


def scripted_chat_model() -> Model:
    """A stand-in provider: searches notes, or proposes a write, then answers in words."""

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        tools = {t.name for t in info.function_tools}
        # The default assistant has every tool; only the agent the test builds is told to write.
        writes = "test_write_note" in tools and WRITER_BRIEF in (info.instructions or "")
        if SKILL_MARKER in (info.instructions or ""):
            return ModelResponse(parts=[TextPart(SKILL_ANSWER)])
        if not tools:
            return ModelResponse(parts=[TextPart("ok")])  # the Settings "Test connection" call
        prompt = _newest_prompt(messages)
        if prompt.startswith("CHECK-MEMORY-E2E:"):
            fact = prompt.removeprefix("CHECK-MEMORY-E2E:").strip()
            answer = (
                "Fact is in memory." if fact in (info.instructions or "") else "Fact is absent."
            )
            return ModelResponse(parts=[TextPart(answer)])
        if prompt.startswith("PROPOSE-MEMORY-E2E:") and "memory_propose" in tools:
            if _has_tool_result(messages):
                return ModelResponse(parts=[TextPart("I proposed a fact.")])
            fact = prompt.removeprefix("PROPOSE-MEMORY-E2E:").strip()
            return ModelResponse(parts=[ToolCallPart("memory_propose", {"text": fact})])
        if BOARD_BRIEF in (info.instructions or ""):
            proposal = _board_proposal(messages)
            if proposal is not None:
                return proposal
        asking = _ask_for(messages)
        if asking is not None:
            answers = _owner_answers(messages)
            if answers:
                return ModelResponse(parts=[TextPart(f"Understood. {answers[-1]}")])
            return ModelResponse(parts=[ToolCallPart("ask_user", asking)])
        if _has_tool_result(messages):
            if writes:
                return ModelResponse(
                    parts=[TextPart("I proposed a note. It is waiting for your approval.")]
                )
            if _asks_to_think(messages):
                # Think again before answering, so the tool row stays on screen for a moment.
                return ModelResponse(parts=[ThinkingPart(RETHINKING), TextPart(ANSWER)])
            return ModelResponse(parts=[TextPart(ANSWER)])
        if writes:
            return ModelResponse(parts=[ToolCallPart("test_write_note", WRITE_ARGS)])
        call = ToolCallPart("search_query", {"q": "ownership"})
        if _asks_to_think(messages):
            return ModelResponse(parts=[ThinkingPart(THINKING), call])
        return ModelResponse(parts=[call])

    return streaming_model(respond, delay=WORD_DELAY_SECONDS)


def scripted_catalog(_provider: str, _key: str | None, _base_url: str | None) -> list[CatalogModel]:
    """Stand in for a provider's model list, so no browser test calls a real provider."""
    return [CatalogModel(id="gpt-e2e", label="gpt-e2e"), CatalogModel(id="gpt-b", label="gpt-b")]


def main(argv: list[str] | None = None) -> None:
    """Parse arguments and serve on loopback."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--static-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    home = require_temp_home()
    watch_server_log()
    install_memory_keyring()
    registry = default_registry()
    register_test_actions(registry)
    chat_model = scripted_chat_model()

    def resolve(name: str) -> Model:
        # Like the real resolver, a profile the owner has not set up in Settings is not usable.
        with app.state.kernel.uow(write=False) as uow:
            found = resolve_profile(uow.session, name)
        if found is None:
            raise AppError(
                ErrorCode.MODEL_UNAVAILABLE,
                f"the '{name}' model profile is not set up yet: choose a model in Settings",
            )
        return chat_model

    app = create_app(
        home,
        serve_port=args.port,
        static_dir=args.static_dir,
        registry=registry,
        fetcher=HttpFetcher(allow_private=True),
        model_factory=model_that_fails_once_for_the_marked_page,
        model_resolver=resolve,
        model_catalog=scripted_catalog,
    )
    uvicorn.run(app, host=LOOPBACK_HOST, port=args.port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
