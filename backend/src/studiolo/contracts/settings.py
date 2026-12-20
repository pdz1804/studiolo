"""App-wide display choices saved in `app_settings`."""

from pydantic import BaseModel, Field


class ChatSettings(BaseModel):
    """What a chat shows on screen."""

    show_thinking: bool = Field(
        default=True,
        description="Show the thinking box in chat.",
    )
