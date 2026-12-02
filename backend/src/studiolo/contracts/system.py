"""Shapes of the kernel's own system actions."""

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
    vault_path: str
    action_count: int


class ReindexInput(BaseModel):
    """Options of `vault.reindex`."""

    # Allow a reindex that empties the index or drops over half of it (unmounted vault guard).
    force: bool = False


ReindexOutput = ReindexReport
