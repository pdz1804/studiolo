"""Automations module: triggers (cron, app event, file) that start agent runs."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.automations.actions import register as _register


def register_automation_actions(registry: ActionRegistry) -> None:
    """Register the automation actions (owner surfaces only)."""
    _register(registry)


__all__ = ["register_automation_actions"]
