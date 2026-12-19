"""The chosen look in `app_settings`, read back by the UI and written into the served page."""

import json
import logging

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.appearance import Appearance
from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry, Kernel

log = logging.getLogger(__name__)
APPEARANCE_KEY = "settings.appearance"
APPEARANCE_EVENT = "settings.appearance_changed"
HUMAN = frozenset({Surface.UI, Surface.CLI})


def load(session: Session) -> Appearance:
    """Read the saved look, or the original Vở Ô Li look when none is stored.

    The row is one JSON object. A partial value fills omitted fields from the defaults; an
    unreadable value falls back to the original look, so an older setting or a damaged row can
    never stop the page from opening.
    """
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": APPEARANCE_KEY}
    ).scalar_one_or_none()
    if raw is None:
        return Appearance()
    try:
        stored = json.loads(str(raw))
        if not isinstance(stored, dict):
            raise ValueError("the saved appearance is not an object")
        return Appearance.model_validate(stored)
    except ValueError:
        log.warning("the saved appearance could not be read; using the original look")
        return Appearance()


def read(kernel: Kernel) -> Appearance:
    """Read the saved look in a read-only unit of work (used when serving the page)."""
    with kernel.uow(write=False) as uow:
        return load(uow.session)


def register_appearance_actions(registry: ActionRegistry) -> None:
    """Register reading and saving the owner's look."""

    @registry.action(
        name="settings.appearance.get", input=Empty, output=Appearance,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_appearance(ctx: ActionContext, _: Empty) -> Appearance:
        """Read the chosen look; a missing setting is the original Vở Ô Li look."""
        return load(ctx.session)

    @registry.action(
        name="settings.appearance.set", input=Appearance, output=Appearance,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def set_appearance(ctx: ActionContext, data: Appearance) -> Appearance:
        """Save the chosen look for every screen and the next start of the app."""
        ctx.session.execute(
            text(
                "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
                "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
                "updated = excluded.updated"
            ),
            {
                "key": APPEARANCE_KEY,
                "value": data.model_dump_json(),
                "now": utc_now_iso(),
            },
        )
        ctx.emit(APPEARANCE_EVENT, data.model_dump(mode="json"))
        return data
