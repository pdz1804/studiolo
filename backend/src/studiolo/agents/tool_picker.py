"""Choosing which tools one message starts with, by meaning (ADR 0012).

The question is compared with the tool index and the closest tools and skills are loaded, next to a
few that always are. This narrows what the model looks at; it never decides for it: the model picks
what to call, and can look for anything that was left out with `search_tools`.

Every failure opens up instead of closing: without the local model the agent sees all its tools.
"""

import asyncio
import functools
import logging
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace

import numpy as np
from pydantic_ai import RunContext
from pydantic_ai.capabilities import AbstractCapability, PrepareTools, ToolSearch
from pydantic_ai.messages import ModelMessage, ModelRequest, ToolCallPart, UserPromptPart
from pydantic_ai.tools import ToolDefinition

from studiolo.agents import skills
from studiolo.agents.ask import ASK_TOOL
from studiolo.agents.tool_guides import SKILL_OPENER, SKILL_PREFIX
from studiolo.agents.tool_index import ToolIndex, Vectors, load_index, rank
from studiolo.agents.tools import RunDeps, tool_name
from studiolo.kernel import Kernel
from studiolo.storage.embeddings import Embedder

log = logging.getLogger(__name__)
# Reading the two main places, and the two things people ask for most. Memory is always loaded so
# a lasting fact mentioned in passing can be proposed even when the message is not a request.
ALWAYS = (
    "search.query", "library.notes.get", "board.tasks.list", "board.tasks.get",
    "board.tasks.create", "library.draft", "memory.propose",
)  # fmt: skip
_CLAUSE_END = re.compile(r"[:.;]\s")
# Quotation marks, not the apostrophe inside a word ("don't").
_QUOTED = re.compile(
    r"""(?<!\w)(?:"[^"]+"|'.+?'(?!\w)|[\u201c\u2018\u00ab].+?[\u201d\u2019\u00bb](?!\w))"""
)
PICKS = 8
# With this many tools or fewer there is nothing to gain from hiding any.
SHOW_ALL = PICKS + len(ALWAYS)
FOUND_PER_SEARCH = 5
SEARCH_DESCRIPTION = (
    "Find more of YOUR OWN tools by what they do, when none of the tools you have fits the "
    "request. This does not search the owner's notes or tasks."
)


@dataclass(frozen=True)
class Picks:
    """What one run starts with."""

    tools: frozenset[str]
    skills: tuple[str, ...]


@functools.lru_cache(maxsize=256)
def _skill_vectors(embedder: Embedder, text: str) -> Vectors:
    return np.asarray(embedder.embed([text]), dtype=np.float32)


def _with_openings(questions: Iterable[str]) -> list[str]:
    """Add each message without the text it carries, which would drown the request.

    "Save this: <long text>" is also compared as "Save this", and "Comment 'the van is booked' on
    the moving task" also without the quoted words.
    """
    texts: dict[str, None] = {}
    for question in questions:
        texts[question] = None
        texts[_CLAUSE_END.split(question, maxsplit=1)[0]] = None
        texts[" ".join(_QUOTED.sub(" ", question).split())] = None
    return [t for t in texts if t]


def pick(
    embedder: Embedder,
    index: ToolIndex,
    questions: Sequence[str],
    granted: Iterable[str],
    skill_texts: dict[str, str],
) -> Picks:
    """Choose the closest tools and skills for `questions` (the new message and the one before)."""
    names = list(granted)
    candidates = {i: index.vectors[i] for i in names if i in index.vectors}
    for skill_id, description in skill_texts.items():
        key = SKILL_PREFIX + skill_id
        known = index.vectors.get(key)
        candidates[key] = known if known is not None else _skill_vectors(embedder, description)
    asked = np.asarray(embedder.embed(_with_openings(questions)), dtype=np.float32)
    best = rank(asked, candidates)[:PICKS]
    chosen_skills = tuple(i.removeprefix(SKILL_PREFIX) for i in best if i.startswith(SKILL_PREFIX))
    tools = {i for i in best if not i.startswith(SKILL_PREFIX)} | set(ALWAYS)
    tools |= {n for n in names if n not in index.vectors and n != SKILL_OPENER}
    if chosen_skills:
        tools.add(SKILL_OPENER)
    return Picks(frozenset(tools & set(names)), chosen_skills)


def _earlier(history: Sequence[ModelMessage]) -> tuple[str | None, set[str]]:
    """Return the owner's previous message and the tools this conversation already used."""
    previous: str | None = None
    used: set[str] = set()
    for message in history:
        for part in message.parts:
            if isinstance(part, ToolCallPart):
                used.add(part.tool_name)
            elif (
                isinstance(message, ModelRequest)
                and isinstance(part, UserPromptPart)
                and isinstance(part.content, str)
            ):
                previous = part.content
    return previous, used


def pick_for_run(
    kernel: Kernel,
    granted: Sequence[str],
    skill_texts: dict[str, str],
    question: str,
    history: Sequence[ModelMessage] = (),
) -> Picks | None:
    """Pick for one message (blocking), or None to show everything."""
    embedder = kernel.local_model
    if len(granted) <= SHOW_ALL or not embedder.ready():
        return None
    try:
        index = load_index()
        if index.model_id != embedder.model_id:
            log.warning("the tool index was built with another model; showing every tool")
            return None
        previous, used = _earlier(history)
        # A follow-up such as "yes, do that" means nothing on its own.
        questions = [question] if previous is None else [question, previous]
        picks = pick(embedder, index, questions, granted, skill_texts)
    except Exception:  # a damaged model file must never stop a chat
        log.exception("could not choose tools; showing every tool")
        return None
    kept = {n for n in granted if tool_name(n) in used}
    return replace(picks, tools=picks.tools | kept)


async def _hide_the_rest(
    ctx: RunContext[RunDeps], defs: list[ToolDefinition]
) -> list[ToolDefinition]:
    picks = ctx.deps.picks
    if picks is None:
        return defs
    shown = {tool_name(n) for n in picks.tools}
    # Asking back needs no search to find it: whatever the message, the model may need to ask.
    return [
        d if d.name in shown or d.name == ASK_TOOL else replace(d, defer_loading=True) for d in defs
    ]


async def _find_more(
    ctx: RunContext[RunDeps], queries: Sequence[str], tools: Sequence[ToolDefinition]
) -> list[str]:
    """Search the hidden tools by meaning. Only tools this run may use are ever offered to it."""
    available = [t.name for t in tools]
    try:
        vectors = {tool_name(i): v for i, v in load_index().vectors.items()}
        candidates = {n: vectors[n] for n in available if n in vectors}
        # Loading the model takes a second; on the event loop it would freeze every other chat.
        asked = await asyncio.to_thread(ctx.deps.kernel.local_model.embed, list(queries))
        return rank(np.asarray(asked, dtype=np.float32), candidates)[:FOUND_PER_SEARCH]
    except Exception:
        log.exception("could not search the tools; offering all of them")
        return available


def capabilities(granted: Sequence[str]) -> list[AbstractCapability[RunDeps]]:
    """Build what an agent needs to start small and find the rest (nothing for a small agent)."""
    if len(granted) <= SHOW_ALL:
        return []
    return [
        PrepareTools(_hide_the_rest),
        # `_find_more` limits itself; the framework's own limit of 10 would cut its fallback.
        ToolSearch(
            strategy=_find_more, tool_description=SEARCH_DESCRIPTION, max_results=len(granted)
        ),
    ]


def usable_skills(kernel: Kernel, attached: Iterable[str]) -> dict[str, str]:
    """Skills an agent may open by itself: id -> description (attached ones are already loaded)."""
    skip = set(attached)
    return {
        r.id: r.manifest.description
        for r in skills.all_skills(kernel.home)
        if r.manifest is not None and r.id not in skip
    }


def skill_list(ctx: RunContext[RunDeps]) -> str:
    """Instructions naming the skills that fit this message."""
    offered = ctx.deps.skills
    if ctx.deps.picks is not None:
        offered = {i: offered[i] for i in ctx.deps.picks.skills if i in offered}
    if not offered:
        return ""
    lines = "\n".join(f"- {i}: {text}" for i, text in offered.items())
    return f"Skills you can open with skills_open when one fits:\n{lines}"
