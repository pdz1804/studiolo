"""Skills module: the catalogue of SKILL.md folders (System and Yours)."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.skills.actions import register as _register


def register_skill_actions(registry: ActionRegistry) -> None:
    """Register the skill catalogue actions (owner surfaces only: agents never edit skills)."""
    _register(registry)


__all__ = ["register_skill_actions"]
