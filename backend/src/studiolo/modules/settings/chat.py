"""The chat display choices in `app_settings`, read back by the UI."""

import json
import logging

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.ids import utc_now_iso
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.settings import ChatSettings
from studiolo.kernel import ActionContext, ActionRegistry

log = logging.getLogger(__name__)
CHAT_KEY = "settings.chat"
CHAT_EVENT = "settings.chat_changed"
HUMAN = frozenset({Surface.UI, Surface.CLI})


def load(session: Session) -> ChatSettings:
    """Read the saved chat choices, or the defaults when none or an unreadable row is stored."""
    raw = session.execute(
        text("SELECT value_json FROM app_settings WHERE key = :key"), {"key": CHAT_KEY}
    ).scalar_one_or_none()
    if raw is None:
        return ChatSettings()
    try:
        stored = json.loads(str(raw))
        if not isinstance(stored, dict):
            raise ValueError("the saved chat settings are not an object")
        return ChatSettings.model_validate(stored)
    except ValueError:
        log.warning("the saved chat settings could not be read; using the defaults")
        return ChatSettings()


def register_chat_actions(registry: ActionRegistry) -> None:
    """Register reading and saving the chat display choices."""

    @registry.action(
        name="settings.chat.get", input=Empty, output=ChatSettings,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_chat(ctx: ActionContext, _: Empty) -> ChatSettings:
        """Read the chat display choices; a missing setting shows thinking."""
        return load(ctx.session)

    @registry.action(
        name="settings.chat.set", input=ChatSettings, output=ChatSettings,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def set_chat(ctx: ActionContext, data: ChatSettings) -> ChatSettings:
        """Save the chat display choices for every chat and the next start of the app."""
        ctx.session.execute(
            text(
                "INSERT INTO app_settings (key, value_json, updated) VALUES (:key, :value, :now) "
                "ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, "
                "updated = excluded.updated"
            ),
            {"key": CHAT_KEY, "value": data.model_dump_json(), "now": utc_now_iso()},
        )
        ctx.emit(CHAT_EVENT, data.model_dump(mode="json"))
        return data
