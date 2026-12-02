"""The Action Registry: every capability is registered here once, with explicit exposure."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TypeVar, cast

from pydantic import BaseModel

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel.context import ActionContext

Handler = Callable[[ActionContext, BaseModel], BaseModel]
In = TypeVar("In", bound=BaseModel)
Out = TypeVar("Out", bound=BaseModel)


@dataclass(frozen=True)
class ActionSpec:
    """Declaration of one action (ADR 0005)."""

    name: str
    input_model: type[BaseModel]
    output_model: type[BaseModel]
    permission: Permission
    handler: Handler
    # Nothing is exposed anywhere unless listed here.
    surfaces: frozenset[Surface] = field(default_factory=lambda: frozenset[Surface]())
    # True: the action accepts an idempotency key and replays the stored result for repeats.
    idempotent: bool = False
    version: int = 1
    # False only for (a) the actions that decide approvals, which must never queue behind the gate,
    # and (b) staging writes whose own review queue is the owner's approval (`library.draft`:
    # it can only insert a pending review row and never touches the vault or the notes index).
    gated: bool = True
    description: str = ""


class ActionRegistry:
    """Name -> ActionSpec. Empty by default; features register what they expose."""

    def __init__(self) -> None:
        """Start empty."""
        self._actions: dict[str, ActionSpec] = {}

    def register(self, spec: ActionSpec) -> None:
        """Add an action; duplicate names are a programming error."""
        if spec.name in self._actions:
            raise ValueError(f"action already registered: {spec.name}")
        self._actions[spec.name] = spec

    def action(
        self,
        *,
        name: str,
        input: type[In],
        output: type[Out],
        permission: Permission,
        surfaces: frozenset[Surface] = frozenset(),
        idempotent: bool = False,
        version: int = 1,
        gated: bool = True,
    ) -> Callable[[Callable[[ActionContext, In], Out]], Callable[[ActionContext, In], Out]]:
        """Register via decorator; the handler's docstring becomes the description."""

        def decorate(fn: Callable[[ActionContext, In], Out]) -> Callable[[ActionContext, In], Out]:
            # The cast is safe: invoke validates input against `input` before calling the handler.
            self.register(
                ActionSpec(
                    name=name,
                    input_model=input,
                    output_model=output,
                    permission=permission,
                    handler=cast(Handler, fn),
                    surfaces=surfaces,
                    idempotent=idempotent,
                    version=version,
                    gated=gated,
                    description=(fn.__doc__ or "").strip(),
                )
            )
            return fn

        return decorate

    def get(self, name: str) -> ActionSpec:
        """Look an action up by name."""
        spec = self._actions.get(name)
        if spec is None:
            raise AppError(ErrorCode.ACTION_NOT_FOUND, f"unknown action: {name}")
        return spec

    def names(self) -> list[str]:
        """All registered names, sorted."""
        return sorted(self._actions)

    def for_surface(self, surface: Surface) -> list[ActionSpec]:
        """Actions exposed on `surface`, sorted by name."""
        return [self._actions[n] for n in self.names() if surface in self._actions[n].surfaces]
