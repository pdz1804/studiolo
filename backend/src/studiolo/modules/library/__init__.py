"""Library module: collections, notes, tags, trash, the review inbox and search."""

from studiolo.kernel import ActionRegistry
from studiolo.modules.library import (
    collection_actions,
    import_actions,
    note_actions,
    recall_actions,
    review_actions,
    search_actions,
    trash_actions,
    week_actions,
)


def register_library_actions(registry: ActionRegistry) -> None:
    """Register every Library action (explicit, so an empty registry stays possible)."""
    for part in (
        collection_actions,
        note_actions,
        import_actions,
        trash_actions,
        review_actions,
        search_actions,
        recall_actions,
        week_actions,
    ):
        part.register(registry)


__all__ = ["register_library_actions"]
