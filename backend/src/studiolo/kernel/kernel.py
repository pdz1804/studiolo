"""The Kernel: wires the database, vault, event bus and registry for one data directory."""

from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import datetime

from pydantic_ai.models import Model

from studiolo.contracts.profiles import CatalogModel
from studiolo.kernel.events import EventBus
from studiolo.kernel.registry import ActionRegistry
from studiolo.kernel.scheduler import Scheduler, local_now
from studiolo.storage.database import Database
from studiolo.storage.embeddings import (
    Embedder,
    embedder_from_env,
    search_by_meaning_enabled,
)
from studiolo.storage.local_model import (
    LocalEmbedder,
    LocalModel,
    ModelDownloader,
    model_dir,
)
from studiolo.storage.migrate import current_revision, migrate
from studiolo.storage.paths import StudioloHome
from studiolo.storage.uow import UnitOfWork, unit_of_work
from studiolo.storage.vault import VaultService

Clock = Callable[[], datetime]
ModelCatalog = Callable[[str, str | None, str | None], list[CatalogModel]]


class Kernel:
    """Everything an action handler may use besides its own transaction."""

    def __init__(
        self,
        home: StudioloHome,
        registry: ActionRegistry,
        embedder: Embedder | None = None,
        clock: Clock | None = None,
        local_model: LocalModel | None = None,
    ) -> None:
        """Open the data dir: create it, back up and migrate the DB, start the bus.

        `embedder` enables hybrid search when search by meaning is off; by default it comes from
        STUDIOLO_EMBEDDING_MODEL (None keeps that off-state keyword-only). `local_model` replaces
        the pinned local model in tests.
        """
        home.ensure()
        self.home = home
        self.registry = registry
        self._default_embedder: Embedder | None = (
            embedder if embedder is not None else embedder_from_env()
        )
        self.model_folder = model_dir(home)
        self.local_model: LocalModel = local_model or LocalEmbedder(self.model_folder)
        self._search_by_meaning = False
        self._model_downloader: ModelDownloader | None = None
        self.embedding_wake: Callable[[], None] | None = None
        # The injected clock: schedules, review dates and "today" in prompts all read it.
        self.clock: Clock = clock or local_now
        self.db = Database(home.db_path)
        self.last_backup = migrate(self.db.engine, home.db_path, home.backups_dir)
        self.vault = VaultService(home.vault_dir)
        self.bus = EventBus(self.db.engine, clock=lambda: self.clock())
        # Flush anything a previous run committed but never relayed, then trim old history.
        self.bus.relay()
        self.bus.prune()
        with self.uow(write=False) as uow:
            self._search_by_meaning = search_by_meaning_enabled(uow.session)
        self.embedder: Embedder | None = self._active_embedder()
        # Set by the app: turns a Model Profile name into a model. None means "use the real one".
        self.model_resolver: Callable[[str], Model] | None = None
        # Lists a provider's models (provider, key, base URL). None means "ask the real provider".
        self.model_catalog: ModelCatalog | None = None
        # Set by the running app (None in the CLI/MCP): starts automations in the background.
        self.scheduler: Scheduler | None = None

    def uow(self, *, write: bool = True) -> AbstractContextManager[UnitOfWork]:
        """Open a unit of work (DB transaction plus staged file operations).

        Write units take the database write lock up front; pass `write=False` for pure reads.
        """
        return unit_of_work(self.db.engine, write=write)

    def schema_revision(self) -> str | None:
        """Return the current Alembic revision of the database."""
        return current_revision(self.db.engine)

    @property
    def search_by_meaning(self) -> bool:
        """Whether the owner turned on search by meaning."""
        return self._search_by_meaning

    def _active_embedder(self) -> Embedder | None:
        if self._search_by_meaning:
            return self.local_model if self.local_model.ready() else None
        return self._default_embedder

    def refresh_embedder(self) -> Embedder | None:
        """Pick the embedder that matches the saved setting and whether its model is ready."""
        self.embedder = self._active_embedder()
        return self.embedder

    @property
    def model_downloading(self) -> bool:
        """Whether the local model is being fetched right now."""
        return self._model_downloader is not None and self._model_downloader.running

    @property
    def model_download_error(self) -> str | None:
        """Why the last local model download failed, if it did."""
        return None if self._model_downloader is None else self._model_downloader.error

    def apply_search_by_meaning(self, enabled: bool) -> None:
        """Switch search by meaning at runtime, fetching the local model when needed."""
        self._search_by_meaning = enabled
        self.refresh_embedder()
        if enabled:
            self.ensure_local_model()
        elif self._model_downloader is not None:
            self._model_downloader.stop()
            self._model_downloader = None
        if self.embedding_wake is not None:
            self.embedding_wake()

    def ensure_local_model(self) -> None:
        """Download the local model in the background when it is missing."""
        if self.local_model.ready():
            self.refresh_embedder()
            return
        if self._model_downloader is not None and self._model_downloader.running:
            return
        self._model_downloader = ModelDownloader(
            self.model_folder, on_ready=self._local_model_ready
        )
        self._model_downloader.start()

    def _local_model_ready(self) -> None:
        self.refresh_embedder()
        if self.embedding_wake is not None:
            self.embedding_wake()

    def close(self) -> None:
        """Release the local model and the database connections."""
        self.local_model.unload()
        self.db.dispose()
