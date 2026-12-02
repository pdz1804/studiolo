"""Capture pipeline: fetch -> extract -> store snapshot -> Distill run.

It runs outside any action's transaction (the network and the model are slow), in worker threads
started by the app, or inline from the CLI. Each state change is its own short transaction.
"""

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

from pydantic_ai.models import Model
from sqlalchemy import text

from studiolo.agents import run_store
from studiolo.agents.distiller import AGENT_ID, DistillSource, run_distill
from studiolo.agents.profiles import FAST, load_profile, resolve_model
from studiolo.contracts.capture import CaptureStatus
from studiolo.contracts.errors import AppError
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Event, Kernel
from studiolo.modules.capture import snapshots
from studiolo.modules.capture.actions import QUEUED_TOPIC
from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import Fetcher
from studiolo.storage.outbox import enqueue

log = logging.getLogger(__name__)
ModelFactory = Callable[[], Model]


class CapturePipeline:
    """Processes one queued snapshot end to end."""

    def __init__(
        self,
        kernel: Kernel,
        fetcher: Fetcher,
        model_factory: ModelFactory | None = None,
        profile: str = FAST,
    ) -> None:
        """Bind the collaborators; `model_factory` defaults to the keychain-backed profile."""
        self._kernel = kernel
        self._fetcher = fetcher
        self._profile = profile
        self._model_factory = model_factory or (lambda: resolve_model(load_profile(profile)))

    def _status(self, snapshot_id: UUID) -> CaptureStatus:
        with self._kernel.uow(write=False) as uow:
            return snapshots.get_status(uow.session, snapshot_id)

    def _fail(self, snapshot_id: UUID, message: str) -> None:
        with self._kernel.uow() as uow:
            snapshots.mark_failed(uow.session, snapshot_id, message)
            enqueue(
                uow.session, "capture.failed", {"snapshot_id": str(snapshot_id), "error": message}
            )
        self._kernel.bus.relay()

    def process(self, snapshot_id: UUID) -> CaptureStatus:
        """Fetch and distill one queued snapshot; a second call for the same id is a no-op."""
        with self._kernel.uow() as uow:
            if not snapshots.claim(uow.session, snapshot_id):
                return snapshots.get_status(uow.session, snapshot_id)
            url = str(
                uow.session.execute(
                    text("SELECT url FROM source_snapshots WHERE id = :i"), {"i": str(snapshot_id)}
                ).scalar_one()
            )
        try:
            page = self._fetcher.fetch(url)
            page_text = extract_readable(page)
        except AppError as exc:
            self._fail(snapshot_id, exc.message)
            return self._status(snapshot_id)
        except Exception as exc:  # a fetcher bug must not leave the capture stuck in `fetching`
            log.exception("capture %s crashed while fetching", snapshot_id)
            self._fail(snapshot_id, f"{type(exc).__name__}: {exc}")
            return self._status(snapshot_id)
        with self._kernel.uow() as uow:
            snapshots.mark_fetched(
                uow.session,
                snapshot_id,
                final_url=page.final_url,
                title=page_text.title,
                attribution=page_text.attribution,
                content=page_text.text,
            )
            enqueue(uow.session, "capture.fetched", {"snapshot_id": str(snapshot_id)})
        self._kernel.bus.relay()
        self._distill(
            snapshot_id,
            DistillSource(snapshot_id, page.final_url, page_text.title, page_text.text),
        )
        return self._status(snapshot_id)

    def resume(self, snapshot_id: UUID, unfinished_run: UUID | None = None) -> None:
        """Re-run the Distiller for a page that was fetched but never distilled."""
        with self._kernel.uow(write=False) as uow:
            _, final_url, title, content = snapshots.load_content(uow.session, snapshot_id)
        if unfinished_run is not None:
            run_store.finish_run(
                self._kernel, unfinished_run, RunStatus.FAILED, error="interrupted by a restart"
            )
        self._distill(snapshot_id, DistillSource(snapshot_id, final_url, title, content))

    def _distill(self, snapshot_id: UUID, source: DistillSource) -> None:
        try:
            model = self._model_factory()
        except AppError as exc:  # no key / profile: the run log shows why nothing was drafted
            run_id = run_store.start_run(
                self._kernel,
                trigger="capture",
                agent_id=AGENT_ID,
                subject=str(snapshot_id),
                model_profile=self._profile,
            )
            run_store.finish_run(
                self._kernel, run_id, RunStatus.FAILED, error=f"{exc.code}: {exc.message}"
            )
            self._link_run(snapshot_id, run_id)
            return
        run_distill(
            self._kernel, source, model, self._profile,
            on_start=lambda run_id: self._link_run(snapshot_id, run_id),
        )  # fmt: skip

    def _link_run(self, snapshot_id: UUID, run_id: UUID) -> None:
        with self._kernel.uow() as uow:
            snapshots.set_run(uow.session, snapshot_id, run_id)


class CaptureWorker:
    """Runs queued captures on a small thread pool.

    The bus calls `_on_event` synchronously from whichever thread relayed, so it only hands the id
    to the pool. A sweep at start-up picks up captures queued by the CLI or left over by a crash.
    """

    def __init__(self, kernel: Kernel, pipeline: CapturePipeline, workers: int = 2) -> None:
        """Create the pool; nothing runs until `start`."""
        self._kernel = kernel
        self._pipeline = pipeline
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="capture")
        self._unsubscribe: Callable[[], None] | None = None

    def start(self) -> None:
        """Subscribe to new captures and queue everything already waiting."""
        self._unsubscribe = self._kernel.bus.subscribe(self._on_event)
        with self._kernel.uow() as uow:
            waiting = snapshots.requeue_stale(uow.session)
            stuck = snapshots.stuck_after_fetch(uow.session)
        for snapshot_id in waiting:
            self._pool.submit(self._run, snapshot_id)
        for snapshot_id, unfinished in stuck:
            self._pool.submit(self._resume, snapshot_id, unfinished)

    def stop(self) -> None:
        """Stop listening and drop queued work (a running capture finishes its step)."""
        if self._unsubscribe is not None:
            self._unsubscribe()
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _on_event(self, event: Event) -> None:
        if event.topic == QUEUED_TOPIC:
            self._pool.submit(self._run, UUID(str(event.payload["snapshot_id"])))

    def _resume(self, snapshot_id: UUID, unfinished: UUID | None) -> None:
        try:
            self._pipeline.resume(snapshot_id, unfinished)
        except Exception:
            log.exception("resuming capture %s failed unexpectedly", snapshot_id)

    def _run(self, snapshot_id: UUID) -> None:
        try:
            self._pipeline.process(snapshot_id)
        except Exception:  # last resort: the pool must survive any single capture
            log.exception("capture %s failed unexpectedly", snapshot_id)
