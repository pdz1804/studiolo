"""Asking the owner a question in the middle of an answer, and waiting for it.

`ask_user` is a runtime tool of chat runs, not a registry action: it grants no authority and has
no surface of its own, and automations (which have nobody to answer) never get it. The tool ends
the run with a deferred call of kind "question". The question is saved with the thread, so it
survives closing the app; the owner's answer starts a new run that carries it back as the tool's
result (ADR 0003, deferred tool calls).
"""

from typing import Annotated

from pydantic import Field
from pydantic_ai import CallDeferred, ModelRetry, RunContext, Tool

from studiolo.agents.tools import RunDeps
from studiolo.contracts.chat import QuestionAnswer, QuestionStyle

ASK_TOOL = "ask_user"
MIN_CHOICES = 2
MAX_CHOICES = 8
MAX_OPTION_CHARS = 80
DESCRIPTION = (
    "Ask the owner one question and wait for the answer. Use it when you cannot go on without "
    "their choice (which of several things they mean, a preference only they know), never for "
    "something a tool can look up and never to ask permission for a change (the app asks that by "
    "itself). Ask one question at a time. style: 'buttons' (the owner picks one of 2 to 8 short "
    "options), 'checkboxes' (the owner picks any of 2 to 8 short options) or 'text' (the owner "
    "types an answer; no options). The owner can always type their own answer, whatever the style."
)
INSTRUCTIONS = (
    "You can ask the owner a question with ask_user when their request leaves a real choice only "
    "they can make. Do that instead of guessing, and only then. The answer comes back as the "
    "tool's result."
)
ONE_AT_A_TIME = (
    "error: you already asked a question in this step. Ask one question at a time, and wait for "
    "the owner's answer before you ask the next."
)


async def ask_user(
    ctx: RunContext[RunDeps],
    question: Annotated[str, Field(min_length=1, max_length=300)],
    style: QuestionStyle,
    options: Annotated[list[str], Field(max_length=MAX_CHOICES)] | None = None,
) -> str:
    """Pause the run on a question for the owner (see `DESCRIPTION`)."""
    if ctx.deps.asked_call is not None:
        return ONE_AT_A_TIME
    choices = list(dict.fromkeys(o.strip() for o in options or [] if o.strip()))
    if any(len(o) > MAX_OPTION_CHARS for o in choices):
        raise ModelRetry(f"keep each option under {MAX_OPTION_CHARS} characters")
    if style == "text":
        choices = []
    elif len(choices) < MIN_CHOICES:
        raise ModelRetry(f"'{style}' needs at least {MIN_CHOICES} different options")
    ctx.deps.asked_call = ctx.tool_call_id  # before anything can wait: the next call sees it
    raise CallDeferred(
        {"question": question.strip(), "style": style, "options": choices}, kind="question"
    )


def ask_tool() -> Tool[RunDeps]:
    """Return the tool a chat run may call to ask the owner something."""
    return Tool(ask_user, name=ASK_TOOL, description=DESCRIPTION, takes_ctx=True)


def answer_for_model(answer: QuestionAnswer) -> str:
    """Say what the owner answered, as the result of the model's `ask_user` call."""
    if answer.you_decide:
        return (
            "The owner answered: you decide. Choose what you think is best and say what you chose."
        )
    parts: list[str] = []
    if answer.choices:
        picked = ", ".join(f'"{c}"' for c in answer.choices)
        parts.append(f"The owner chose: {picked}.")
    if answer.text.strip():
        verb = "added" if answer.choices else "answered"
        parts.append(f'The owner {verb}, in their own words: "{answer.text.strip()}".')
    return " ".join(parts)
