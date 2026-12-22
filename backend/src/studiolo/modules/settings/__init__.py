"""Settings: the owner's app-wide choices saved in the database."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.settings.agents import register_agents_actions
from studiolo.modules.settings.appearance import register_appearance_actions
from studiolo.modules.settings.budget import register_budget_actions
from studiolo.modules.settings.chat import register_chat_actions
from studiolo.modules.settings.first_run import register_first_run_actions
from studiolo.modules.settings.search import register_search_actions
from studiolo.modules.settings.usage import register_usage_actions


def register_settings_actions(registry: ActionRegistry) -> None:
    """Register the Settings actions (explicit, so an empty registry stays possible)."""
    register_agents_actions(registry)
    register_appearance_actions(registry)
    register_budget_actions(registry)
    register_chat_actions(registry)
    register_first_run_actions(registry)
    register_search_actions(registry)
    register_usage_actions(registry)


__all__ = ["register_settings_actions"]
