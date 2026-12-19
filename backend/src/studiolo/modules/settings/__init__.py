"""Settings: the owner's app-wide choices saved in the database."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.settings.appearance import register_appearance_actions


def register_settings_actions(registry: ActionRegistry) -> None:
    """Register the Settings actions (explicit, so an empty registry stays possible)."""
    register_appearance_actions(registry)


__all__ = ["register_settings_actions"]
