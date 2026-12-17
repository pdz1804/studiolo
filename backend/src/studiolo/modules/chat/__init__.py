"""Chat module: threads, messages and the streaming agent run."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.chat.actions import register_chat_actions as _register
from studiolo.modules.chat.memory import register_memory_actions


def register_chat_actions(registry: ActionRegistry) -> None:
    """Register chat threads, files and owner memory."""
    _register(registry)
    register_memory_actions(registry)


__all__ = ["register_chat_actions"]
