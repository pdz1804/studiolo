"""What every agent tool and built-in skill is for, read from `system/tools.yaml`.

The model sees `what`, `when` and `not_for`. The Vietnamese line and the example questions only
help to find the tool: they are embedded into the tool index and never sent to the model.
"""

import functools
import unicodedata
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from studiolo.agents.skills import system_skills
from studiolo.contracts.permissions import Surface
from studiolo.kernel import ActionRegistry
from studiolo.storage.search import fold

GUIDES_PATH = Path(__file__).resolve().parent.parent / "system" / "tools.yaml"
SKILL_PREFIX = "skill:"
SKILL_OPENER = "skills.open"
MIN_EXAMPLES = 4


def without_accents(text: str) -> str:
    """Spell Vietnamese the way it is typed without accents: "ghi chú" becomes "ghi chu"."""
    marks_apart = unicodedata.normalize("NFD", fold(text))
    return "".join(c for c in marks_apart if not unicodedata.combining(c))


class ToolGuide(BaseModel):
    """How one tool (or skill) is described to the model and to the tool finder."""

    model_config = ConfigDict(extra="forbid")

    what: str = Field(min_length=10, max_length=240)
    when: str = Field(min_length=10, max_length=240)
    not_for: str = Field(min_length=10, max_length=200)
    vi: str = Field(min_length=10, max_length=240)
    examples: list[str]

    def for_model(self) -> str:
        """Render the description the model reads."""
        return f"{self.what} Use when: {self.when} Not for: {self.not_for}"

    def for_index(self) -> list[str]:
        """Return the texts a question is compared with.

        Vietnamese is often typed without its accents, which the model reads as different words, so
        every accented text is also kept the way it looks when typed in a hurry.
        """
        texts = [f"{self.what} {self.when}", self.vi, *self.examples]
        return list(dict.fromkeys([*texts, *(without_accents(t) for t in texts)]))


def parse_guides(text: str) -> dict[str, ToolGuide]:
    """Read the guides document."""
    return TypeAdapter(dict[str, ToolGuide]).validate_python(yaml.safe_load(text))


@functools.cache
def load_guides() -> dict[str, ToolGuide]:
    """Load the guides that ship with the app."""
    return parse_guides(GUIDES_PATH.read_text(encoding="utf-8"))


def guide_problems(registry: ActionRegistry, guides: dict[str, ToolGuide]) -> list[str]:
    """Say what is missing or left over, in words a contributor can act on."""
    wanted = {a.name for a in registry.for_surface(Surface.AGENT)}
    wanted |= {SKILL_PREFIX + s.id for s in system_skills()}
    problems = [f"{i}: no entry in system/tools.yaml" for i in sorted(wanted - guides.keys())]
    problems += [
        f"{i}: in system/tools.yaml, but agents have no such tool or skill"
        for i in sorted(guides.keys() - wanted)
    ]
    problems += [
        f"{i}: needs at least {MIN_EXAMPLES} example questions"
        for i, g in sorted(guides.items())
        if i != SKILL_OPENER and len(g.examples) < MIN_EXAMPLES
    ]
    return problems
