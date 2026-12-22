"""Check that the `studiolo agent call` examples in the MCP docs match the actions."""

import json
import re
from pathlib import Path

from studiolo.api.app import default_registry
from studiolo.kernel import Kernel
from studiolo.storage.paths import StudioloHome

DOCS = Path(__file__).resolve().parents[2] / "docs" / "mcp.md"
EXAMPLE = re.compile(r"studiolo agent call ([\w.]+)(?: --input '([^']*)')?")


def test_agent_call_examples_validate_against_their_action_inputs() -> None:
    examples = EXAMPLE.findall(DOCS.read_text(encoding="utf-8"))
    assert examples
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    try:
        for action, raw in examples:
            spec = kernel.registry.get(action)
            payload = json.loads(raw) if raw else {}
            assert isinstance(payload, dict), action
            spec.input_model.model_validate(payload)
    finally:
        kernel.close()
