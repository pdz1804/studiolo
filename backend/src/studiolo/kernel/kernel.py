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
from studiolo.storage.embeddings import Embedder, embedder_from_env
from studiolo.storage.local_model import LocalEmbedder, LocalModel, model_dir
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
    ) -> None:
        """Open the data dir: create it, back up and migrate the DB, start the bus.

        `embedder` enables hybrid search; by default it comes from STUDIOLO_EMBEDDING_MODEL
        (None keeps search keyword-only).
        """
        home.ensure()
        self.home = home
        self.registry = registry
        self.embedder: Embedder | None = embedder or embedder_from_env()
        # The small local model that finds tools by meaning; unused until its files are there.
        self.local_model: LocalModel = LocalEmbedder(model_dir(home))
        # The injected clock: schedules, review dates and "today" in prompts all read it.
        self.clock: Clock = clock or local_now
        self.db = Database(home.db_path)
        self.last_backup = migrate(self.db.engine, home.db_path, home.backups_dir)
        self.vault = VaultService(home.vault_dir)
        self.bus = EventBus(self.db.engine, clock=lambda: self.clock())
        # Flush anything a previous run committed but never relayed, then trim old history.
        self.bus.relay()
        self.bus.prune()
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

    def close(self) -> None:
        """Release the local model and the database connections."""
        self.local_model.unload()
        self.db.dispose()
