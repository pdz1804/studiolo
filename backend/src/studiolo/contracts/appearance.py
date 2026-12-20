"""Shapes of the saved look: theme, ink colour, fonts, text size, spacing and grid paper."""

from typing import Literal

from pydantic import BaseModel, Field

# Option ids follow the approved Settings > Appearance design so the UI can use them directly.
Theme = Literal["oli", "nga", "la", "bang"]
InkColour = Literal["tim", "xanh", "la"]
TitleFont = Literal["hand", "sans"]
TextFont = Literal["sans", "serif"]
TextSize = Literal["s", "m", "l"]
Spacing = Literal["c", "t"]
GridPaper = Literal["on", "off"]


class Appearance(BaseModel):
    """The chosen look of every screen; the defaults are the original Vở Ô Li notebook.

    Every field defaults, so a missing setting or an older saved object that lacks a newer
    choice still reads as a complete look.
    """

    theme: Theme = Field(
        default="oli",
        description="oli (Vở Ô Li), nga (Giấy ngà), la (Xanh lá) or bang (Bảng đen).",
    )
    ink: InkColour = Field(
        default="tim",
        description="The owner's ink choice: tim (Purple), xanh (Blue) or la (Green).",
    )
    title_font: TitleFont = Field(
        default="hand",
        description="hand (Handwriting) or sans (Plain) for titles.",
    )
    text_font: TextFont = Field(
        default="sans",
        description="sans (Plain) or serif (Book) for body text.",
    )
    text_size: TextSize = Field(
        default="m",
        description="s (Small), m (Normal) or l (Large) text.",
    )
    spacing: Spacing = Field(
        default="c",
        description="c (Comfortable) or t (Compact) spacing.",
    )
    grid_paper: GridPaper = Field(
        default="on",
        description="on (Show) or off (Hide) the notebook grid.",
    )
