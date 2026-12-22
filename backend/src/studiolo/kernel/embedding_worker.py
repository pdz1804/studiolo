"""Background embedding: vectors are filled after a note is committed, never inside its transaction.

Loading or running an embedding model can take seconds. Doing it while a write transaction holds
SQLite's single write lock would freeze every other writer, so the write path only stores chunk
text. This worker listens for committed note events (and sweeps once at start-up, which also
repairs chunks left without a vector or embedded by an older model) and fills the vectors in small
batches: read pending chunks, embed with no transaction open, then store in a short write.
"""

import contextlib
import logging
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from studiolo.kernel.events import Event
from studiolo.kernel.kernel import Kernel
from studiolo.storage.embeddings import pending_chunks, store_vectors

log = logging.getLogger(__name__)
TOPICS = frozenset({"note.written", "note.restored"})
BATCH = 32


class EmbeddingWorker:
    """Fills missing chunk vectors for the kernel's embedder (a no-op without one)."""

    def __init__(self, kernel: Kernel) -> None:
        """Create the single worker thread; nothing runs until `start`."""
        self._kernel = kernel
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="embedding")
        self._drain_lock = threading.Lock()
        self._unsubscribe: Callable[[], None] | None = None

    def start(self) -> None:
        """Listen for committed notes and queue a sweep of anything already missing."""
        self._unsubscribe = self._kernel.bus.subscribe(self._on_event)
        self.wake()

    def wake(self) -> None:
        """Queue a sweep now, for example after search by meaning was turned on."""
        with contextlib.suppress(RuntimeError):  # the worker was already stopped
            self._pool.submit(self._safe_drain)

    def stop(self) -> None:
        """Stop listening and drop queued work."""
        if self._unsubscribe is not None:
            self._unsubscribe()
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _on_event(self, event: Event) -> None:
        # Called synchronously by the bus after commit: hand off, never embed here.
        if event.topic in TOPICS:
            self._pool.submit(self._safe_drain)

    def _safe_drain(self) -> None:
        try:
            self.drain()
        except Exception:  # the pool must survive; the next event or start-up retries
            log.exception("embedding sweep failed")

    def drain(self) -> int:
        """Embed every chunk that lacks a vector of the current model; returns how many."""
        embedder = self._kernel.embedder
        if embedder is None:
            return 0
        done = 0
        with self._drain_lock:
            while True:
                with self._kernel.uow(write=False) as uow:
                    pending = pending_chunks(uow.session, embedder.model_id, BATCH)
                if not pending:
                    return done
                try:
                    vectors = embedder.embed([text for _, text in pending])  # no transaction open
                except Exception:  # a broken model leaves notes keyword-searchable, no retry loop
                    log.exception("embedding failed; chunks stay keyword-only for now")
                    return done
                with self._kernel.uow() as uow:
                    stored = store_vectors(uow.session, embedder.model_id, pending, vectors)
                done += stored
                if stored == 0:
                    return done
