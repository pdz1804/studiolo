"""Import actions: bring a folder of Markdown notes into the Library."""

from studiolo.contracts.library import ImportInput, ImportOutput
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.library import importer

HUMAN = frozenset({Surface.UI, Surface.CLI})


def register(registry: ActionRegistry) -> None:
    """Register the import action; it stays off MCP and agents."""

    @registry.action(
        name="library.import",
        input=ImportInput,
        output=ImportOutput,
        permission=Permission.WRITE,
        surfaces=HUMAN,
    )  # fmt: skip
    def import_notes(ctx: ActionContext, data: ImportInput) -> ImportOutput:
        """Import Markdown files as new notes; the source is only read and duplicates skip."""
        return importer.import_files(ctx, data.files)
