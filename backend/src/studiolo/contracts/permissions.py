"""Permission levels and surfaces shared by every layer."""

from enum import StrEnum


class Permission(StrEnum):
    """What an action may do; anything above `read` is gated for agents."""

    READ = "read"
    WRITE = "write"
    DANGEROUS = "dangerous"


class Surface(StrEnum):
    """A transport through which an action can be reached."""

    UI = "ui"
    AGENT = "agent"
    MCP = "mcp"
    CLI = "cli"
