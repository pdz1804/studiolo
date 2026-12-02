"""Chat module: threads, messages and the streaming agent run."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.chat.actions import register_chat_actions as _register


def register_chat_actions(registry: ActionRegistry) -> None:
    """Register the chat thread actions."""
    _register(registry)


__all__ = ["register_chat_actions"]
