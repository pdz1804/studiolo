"""Kernel: Action Registry, single invoke path, approval gate, event bus."""

from studiolo.kernel.context import ActionContext, CallerContext
from studiolo.kernel.embedding_worker import EmbeddingWorker
from studiolo.kernel.events import Event, EventBus
from studiolo.kernel.invoke import InvokeResult, invoke
from studiolo.kernel.kernel import Kernel
from studiolo.kernel.registry import ActionRegistry, ActionSpec
from studiolo.kernel.system_actions import register_system_actions

__all__ = [
    "ActionContext",
    "ActionRegistry",
    "ActionSpec",
    "CallerContext",
    "EmbeddingWorker",
    "Event",
    "EventBus",
    "InvokeResult",
    "Kernel",
    "invoke",
    "register_system_actions",
]
