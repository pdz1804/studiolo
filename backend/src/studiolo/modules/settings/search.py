"""Search by meaning: the switch, its saved setting and the local model's download status."""

from pathlib import Path

from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.search import SearchMeaningInput, SearchMeaningSettings
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.embeddings import search_by_meaning_enabled, set_search_by_meaning
from studiolo.storage.local_model import FILES

HUMAN = frozenset({Surface.UI, Surface.CLI})


def _folder(ctx: ActionContext) -> Path:
    folder = getattr(ctx.kernel.local_model, "folder", None)
    return folder if isinstance(folder, Path) else ctx.kernel.model_folder


def _status(ctx: ActionContext) -> SearchMeaningSettings:
    folder = _folder(ctx)
    total = sum(file.size for file in FILES)
    downloaded = 0
    for file in FILES:
        path = folder / file.name
        if path.is_file():
            downloaded += min(path.stat().st_size, file.size)
    if folder.is_dir():
        for part in folder.glob("*.part"):
            try:
                downloaded += part.stat().st_size
            except OSError:  # replaced between listing and stat
                continue
    return SearchMeaningSettings(
        enabled=search_by_meaning_enabled(ctx.session),
        model_ready=ctx.kernel.local_model.ready(),
        downloading=ctx.kernel.model_downloading,
        error=ctx.kernel.model_download_error,
        downloaded_bytes=min(downloaded, total),
        total_bytes=total,
    )


def register_search_actions(registry: ActionRegistry) -> None:
    """Register reading and setting the search-by-meaning switch."""

    @registry.action(
        name="settings.search.get", input=Empty, output=SearchMeaningSettings,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_search(ctx: ActionContext, _: Empty) -> SearchMeaningSettings:
        """Read the switch and how much of the local model is on disk."""
        return _status(ctx)

    @registry.action(
        name="settings.search.set", input=SearchMeaningInput, output=SearchMeaningSettings,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def set_search(ctx: ActionContext, data: SearchMeaningInput) -> SearchMeaningSettings:
        """Save the switch, start the local model download when needed and apply it now."""
        set_search_by_meaning(ctx.session, data.enabled)
        ctx.kernel.apply_search_by_meaning(data.enabled)
        ctx.emit("settings.search_changed", {"enabled": data.enabled})
        return _status(ctx)
