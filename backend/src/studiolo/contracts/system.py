"""Shapes of the kernel's own system actions."""

from typing import Literal

from pydantic import BaseModel

from studiolo.contracts.notes import ReindexReport


class SystemInfoInput(BaseModel):
    """`system.info` takes no arguments."""


class SystemInfoOutput(BaseModel):
    """Runtime facts about this installation (never secrets)."""

    version: str
    schema_revision: str | None
    vector_search: bool
    vector_detail: str
    # "keyword" (FTS5 only) or "hybrid" (FTS5 plus embeddings); never silently one or the other.
    search_mode: Literal["keyword", "hybrid"]
    embedding_model: str | None
    vault_path: str
    action_count: int


class ConnectInfoInput(BaseModel):
    """`system.connect.info` takes no arguments."""


class ConnectInfoOutput(BaseModel):
    """How an outside agent reaches this installation on this computer."""

    # The full command: the frozen executable's path, or `uv run --project <backend> studiolo`.
    command: str
    # The same command as [program, *arguments], ready for a client config file.
    argv: list[str]
    # "frozen" for the installed app, "source" for a checkout run through uv.
    install: Literal["frozen", "source"]
    # Set only when the data folder is not the OS default; pass it as STUDIOLO_HOME.
    data_dir: str | None


FirstRunStatus = Literal["open", "finished", "dismissed"]


class FirstRunState(BaseModel):
    """Whether the first-run guide is still open, finished or dismissed."""

    status: FirstRunStatus = "open"


class FirstRunSetInput(BaseModel):
    """The new state of the first-run guide."""

    status: Literal["finished", "dismissed"]


class ReindexInput(BaseModel):
    """Options of `vault.reindex`."""

    # Allow a reindex that empties the index or drops over half of it (unmounted vault guard).
    force: bool = False


ReindexOutput = ReindexReport
