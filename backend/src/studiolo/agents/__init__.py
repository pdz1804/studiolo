"""Agent runtime slice: model profiles, the run log and the Distiller."""

from studiolo.agents.profile_actions import register_profile_actions
from studiolo.agents.run_actions import register_agent_actions as _register_run_actions
from studiolo.agents.spec_actions import register_spec_actions
from studiolo.kernel import ActionRegistry


def register_agent_actions(registry: ActionRegistry) -> None:
    """Register the run log and the Model Profile actions."""
    _register_run_actions(registry)
    register_profile_actions(registry)
    register_spec_actions(registry)


__all__ = ["register_agent_actions"]
