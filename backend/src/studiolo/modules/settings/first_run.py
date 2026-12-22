"""Whether the first-run guide was finished or dismissed, kept in `app_settings`."""

import json
import logging

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.system import FirstRunSetInput, FirstRunState
from studiolo.kernel import ActionContext, ActionRegistry

log = logging.getLogger(__name__)
FIRST_RUN_KEY = "settings.first_run"
FIRST_RUN_EVENT = "settings.first_run_changed"
HUMAN = frozenset({Surface.UI, Surface.CLI})


def load(session: Session) -> FirstRunState:
    """Read the saved guide state, or an open guide when none or an unreadable row is stored."""
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": FIRST_RUN_KEY}
    ).scalar_one_or_none()
    if raw is None:
        return FirstRunState()
    try:
        stored = json.loads(str(raw))
        if not isinstance(stored, dict):
            raise ValueError("the saved guide state is not an object")
        return FirstRunState.model_validate(stored)
    except ValueError:
        log.warning("the saved guide state could not be read; using the open guide")
        return FirstRunState()


def register_first_run_actions(registry: ActionRegistry) -> None:
    """Register reading and saving the first-run guide state."""

    @registry.action(
        name="settings.first_run.get", input=Empty, output=FirstRunState,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_first_run(ctx: ActionContext, _: Empty) -> FirstRunState:
        """Read whether the first-run guide is open, finished or dismissed."""
        return load(ctx.session)

    @registry.action(
        name="settings.first_run.set", input=FirstRunSetInput, output=FirstRunState,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def set_first_run(ctx: ActionContext, data: FirstRunSetInput) -> FirstRunState:
        """Save whether the first-run guide was finished or dismissed."""
        state = FirstRunState(status=data.status)
        ctx.session.execute(
            text(
                "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
                "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
                "updated = excluded.updated"
            ),
            {"key": FIRST_RUN_KEY, "value": state.model_dump_json(), "now": utc_now_iso()},
        )
        ctx.emit(FIRST_RUN_EVENT, state.model_dump(mode="json"))
        return state
