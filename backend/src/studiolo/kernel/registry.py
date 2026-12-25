"""The Action Registry: every capability is registered here once, with explicit exposure."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TypeVar, cast

from pydantic import BaseModel
from sqlalchemy.orm import Session

from studiolo.contracts.approvals import ApprovalPreview
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel.context import ActionContext

Handler = Callable[[ActionContext, BaseModel], BaseModel]
In = TypeVar("In", bound=BaseModel)
Out = TypeVar("Out", bound=BaseModel)
PreviewFn = TypeVar("PreviewFn", bound=Callable[..., ApprovalPreview])


@dataclass(frozen=True)
class Previewer:
    """How a held invocation describes itself, against the data as it is now. Both only read.

    `summary` is the one line lists show, so it must stay cheap. `preview` is the field-by-field
    view of one request; its last argument is False for a request already decided: the data has
    moved on, so only the summary is meaningful then.
    """

    summary: Callable[[ActionContext, BaseModel], str]
    preview: Callable[[ActionContext, BaseModel, bool], ApprovalPreview]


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
    # The gate checks caller provenance first. This callback only checks the owner's setting.
    automatic_chat_write: Callable[[Session], bool] | None = None
    # Refuses input that could never run, before the owner is asked. No I/O: it only reads input.
    precheck: Callable[[BaseModel], None] | None = None


class ActionRegistry:
    """Name -> ActionSpec. Empty by default; features register what they expose."""

    def __init__(self) -> None:
        """Start empty."""
        self._actions: dict[str, ActionSpec] = {}
        self._previewers: dict[str, Previewer] = {}

    def register(self, spec: ActionSpec) -> None:
        """Add an action; duplicate names are a programming error."""
        if spec.name in self._actions:
            raise ValueError(f"action already registered: {spec.name}")
        if spec.name == "memory.propose":
            if not spec.gated or spec.permission is not Permission.WRITE:
                raise ValueError("memory.propose must be a gated write")
            if spec.surfaces != frozenset({Surface.AGENT}):
                raise ValueError("memory.propose must be agent-only")
        elif spec.automatic_chat_write is not None:
            raise ValueError("only memory.propose may opt into automatic chat writes")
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
        automatic_chat_write: Callable[[Session], bool] | None = None,
        precheck: Callable[[In], None] | None = None,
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
                    automatic_chat_write=automatic_chat_write,
                    # Safe: like the handler, it only ever gets validated `input`.
                    precheck=cast(Callable[[BaseModel], None] | None, precheck),
                )
            )
            return fn

        return decorate

    def previewer(
        self, name: str, summary: Callable[[ActionContext, BaseModel], str]
    ) -> Callable[[PreviewFn], PreviewFn]:
        """Attach a read-only description of what a held `name` would change (approval cards)."""
        spec = self.get(name)

        def decorate(fn: PreviewFn) -> PreviewFn:
            # Safe: both run on input already validated against the action's input model.
            preview = cast(Callable[[ActionContext, BaseModel, bool], ApprovalPreview], fn)
            self._previewers[spec.name] = Previewer(summary, preview)
            return fn

        return decorate

    def preview_of(self, name: str) -> Previewer | None:
        """Return the previewer of an action, or None when it has none."""
        return self._previewers.get(name)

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
