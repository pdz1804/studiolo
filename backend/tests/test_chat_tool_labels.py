"""The chat's plain-words tool names cover exactly the actions an agent can call."""

import re
from pathlib import Path

from studiolo.api.app import default_registry
from studiolo.contracts.permissions import Surface

LABELS = Path(__file__).resolve().parents[2] / "frontend/src/features/chat/tool-labels.ts"


def test_every_agent_action_has_a_label_and_no_other_action_does() -> None:
    labelled = set(re.findall(r'^  "([a-z_.]+)": \[', LABELS.read_text(encoding="utf-8"), re.M))
    callable_by_agents = {a.name for a in default_registry().for_surface(Surface.AGENT)}
    assert labelled == callable_by_agents
