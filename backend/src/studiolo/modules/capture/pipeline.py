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

from studiolo.agents import budget, run_store
from studiolo.agents.distiller import AGENT_ID, DistillSource, run_distill
from studiolo.agents.profile_store import build_model
from studiolo.agents.profiles import FAST
from studiolo.agents.spec_actions import agent_enabled
from studiolo.contracts.capture import CaptureStatus
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Event, Kernel
from studiolo.modules.capture import failures, snapshots
from studiolo.modules.capture.actions import QUEUED_TOPIC, RETRIED_TOPIC, WAITING_TOPIC
from studiolo.modules.capture.extract import MIN_CHARS, Extracted, extract_readable
from studiolo.modules.capture.failures import CaptureFailureError
from studiolo.modules.capture.fetch import PDF_TYPE, FetchedPage, Fetcher
from studiolo.storage.document_text import DocumentReadError, read_document
from studiolo.storage.outbox import enqueue

log = logging.getLogger(__name__)
ModelFactory = Callable[[], Model]


_DOCUMENT_FAILURE_CODES: dict[str, str] = {
    "encrypted": "document_encrypted",
    "unreadable": "document_unreadable",
    "too_large": "document_too_large",
    "too_slow": "document_too_slow",
    "unsupported": "document_unreadable",
}


def _extract_pdf(page: FetchedPage) -> Extracted:
    try:
        pages, title = read_document(page.body, "paper.pdf")
    except DocumentReadError as exc:
        code = _DOCUMENT_FAILURE_CODES[exc.reason]
        raise CaptureFailureError(ErrorCode.CAPTURE_REJECTED, exc.message, code) from exc
    text = "\n\n".join(part for part in pages if part.strip()).strip()
    if len(text) < MIN_CHARS:
        raise CaptureFailureError(
            ErrorCode.CAPTURE_REJECTED,
            "no readable content was found in that PDF",
            "no_readable_text",
        )
    return Extracted(title=title, attribution=None, text=text)


def _extract(page: FetchedPage) -> Extracted:
    if page.content_type == PDF_TYPE:
        return _extract_pdf(page)
    return extract_readable(page)


class CapturePipeline:
    """Processes one queued snapshot end to end."""

    def __init__(
        self,
        kernel: Kernel,
        fetcher: Fetcher,
        model_factory: ModelFactory | None = None,
        profile: str = FAST,
    ) -> None:
        """Bind the collaborators; `model_factory` defaults to the profile saved in Settings."""
        self._kernel = kernel
        self._fetcher = fetcher
        self._profile = profile
        self._model_factory = model_factory or (lambda: build_model(kernel, profile))

    def _status(self, snapshot_id: UUID) -> CaptureStatus:
        with self._kernel.uow(write=False) as uow:
            return snapshots.get_status(uow.session, snapshot_id)

    def _fail(self, snapshot_id: UUID, failure: failures.Failure) -> None:
        """Store the step, code and plain reason, and tell the UI (callers log the raw detail)."""
        with self._kernel.uow() as uow:
            snapshots.mark_failed(uow.session, snapshot_id, failure)
            enqueue(
                uow.session,
                "capture.failed",
                {
                    "snapshot_id": str(snapshot_id),
                    "step": failure.step,
                    "code": failure.code,
                    "reason": failure.reason,
                    **snapshots.cause_of(uow.session, snapshot_id),
                },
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
        except AppError as exc:
            log.warning("capture %s failed to fetch: %s [%s]", snapshot_id, exc.message, url)
            self._fail(snapshot_id, failures.from_fetch_error(exc))
            return self._status(snapshot_id)
        except Exception:  # a fetcher bug must not leave the capture stuck in `fetching`
            log.exception("capture %s crashed while fetching", snapshot_id)
            self._fail(snapshot_id, failures.internal("fetch"))
            return self._status(snapshot_id)
        try:
            page_text = _extract(page)
        except AppError as exc:
            log.warning("capture %s had nothing to extract: %s", snapshot_id, exc.message)
            self._fail(snapshot_id, failures.from_fetch_error(exc, "extract"))
            return self._status(snapshot_id)
        except Exception:
            log.exception("capture %s crashed while extracting", snapshot_id)
            self._fail(snapshot_id, failures.internal("extract"))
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
            enqueue(
                uow.session,
                "capture.fetched",
                {"snapshot_id": str(snapshot_id), **snapshots.cause_of(uow.session, snapshot_id)},
            )
        self._kernel.bus.relay()
        try:  # mark_fetched took the Distill claim in the same transaction
            self._distill(
                snapshot_id,
                DistillSource(snapshot_id, page.final_url, page_text.title, page_text.text),
            )
        finally:
            self._release(snapshot_id)
        return self._status(snapshot_id)

    def resume(self, snapshot_id: UUID, unfinished_run: UUID | None = None) -> None:
        """Re-run the Distiller for a page that was fetched but never distilled.

        The step is claimed first, so a retry and the start-up sweep (or two retries) can never
        run the Distiller twice for one page.
        """
        with self._kernel.uow() as uow:
            if not snapshots.claim_distill(uow.session, snapshot_id):
                return
        try:
            with self._kernel.uow(write=False) as uow:
                _, final_url, title, content = snapshots.load_content(uow.session, snapshot_id)
            if unfinished_run is not None:
                run_store.finish_run(
                    self._kernel, unfinished_run, RunStatus.FAILED, error="interrupted by a restart"
                )
            self._distill(snapshot_id, DistillSource(snapshot_id, final_url, title, content))
        finally:
            self._release(snapshot_id)

    def _release(self, snapshot_id: UUID) -> None:
        with self._kernel.uow() as uow:
            snapshots.release_distill(uow.session, snapshot_id)

    def _wait_for_budget(self, snapshot_id: UUID) -> None:
        """Keep the stored page marked as waiting for the monthly budget to allow drafting."""
        with self._kernel.uow() as uow:
            snapshots.mark_waiting_for_budget(uow.session, snapshot_id)
            enqueue(
                uow.session,
                WAITING_TOPIC,
                {"snapshot_id": str(snapshot_id), **snapshots.cause_of(uow.session, snapshot_id)},
            )
        self._kernel.bus.relay()

    def _reached(self) -> bool:
        with self._kernel.uow(write=False) as uow:
            return budget.reached(uow.session, run_store.local_now(self._kernel))

    def _distill(self, snapshot_id: UUID, source: DistillSource) -> None:
        with self._kernel.uow(write=False) as uow:
            distiller_on = agent_enabled(uow.session, AGENT_ID)
        if not distiller_on:  # the owner switched it off in Agents: no run, the page stays stored
            log.info("capture %s: the Distiller is turned off, nothing drafted", snapshot_id)
            self._fail(snapshot_id, failures.failure("distiller_off"))
            return
        if self._reached():
            self._wait_for_budget(snapshot_id)
            return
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
            unavailable = exc.code is ErrorCode.MODEL_UNAVAILABLE
            log.warning("capture %s has no drafting model: %s", snapshot_id, exc.message)
            self._fail(
                snapshot_id,
                failures.failure("model_unavailable" if unavailable else "model_error"),
            )
            return
        try:
            outcome = run_distill(
                self._kernel, source, model, self._profile,
                on_start=lambda run_id: self._link_run(snapshot_id, run_id),
            )  # fmt: skip
        except AppError as exc:
            if exc.code is ErrorCode.BUDGET_REACHED:
                self._wait_for_budget(snapshot_id)
                return
            log.exception("capture %s crashed while drafting", snapshot_id)
            self._fail(snapshot_id, failures.internal("distill"))
            return
        except Exception:
            log.exception("capture %s crashed while drafting", snapshot_id)
            self._fail(snapshot_id, failures.internal("distill"))
            return
        # A run that saved a draft is a success for the owner even if it then hit its budget.
        if outcome.status is RunStatus.FAILED and not outcome.draft_ids:
            log.warning("capture %s: distill run failed: %s", snapshot_id, outcome.error)
            self._fail(snapshot_id, failures.from_distill_error(outcome.error))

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
            snapshots.release_all_distill_claims(uow.session)  # no worker is alive yet
            waiting = snapshots.requeue_stale(uow.session)
            stuck = snapshots.stuck_after_fetch(uow.session)
        for snapshot_id in waiting:
            self._pool.submit(self._run, snapshot_id)
        for snapshot_id, unfinished in stuck:
            self._pool.submit(self._resume, snapshot_id, unfinished)
        self.catch_up()

    def catch_up(self) -> list[UUID]:
        """Draft the captures held at the budget once the month allows them again."""
        with self._kernel.uow() as uow:
            if budget.reached(uow.session, run_store.local_now(self._kernel)):
                return []
            released = snapshots.release_waiting_for_budget(uow.session)
        for snapshot_id in released:
            self._pool.submit(self._resume, snapshot_id, None)
        return released

    def stop(self) -> None:
        """Stop listening and drop queued work (a running capture finishes its step)."""
        if self._unsubscribe is not None:
            self._unsubscribe()
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _on_event(self, event: Event) -> None:
        if event.topic == QUEUED_TOPIC:
            self._pool.submit(self._run, UUID(str(event.payload["snapshot_id"])))
        elif event.topic == RETRIED_TOPIC:
            snapshot_id = UUID(str(event.payload["snapshot_id"]))
            if event.payload.get("step") in ("fetch", "extract"):
                self._pool.submit(self._run, snapshot_id)  # back in `queued`: full fetch again
            else:
                self._pool.submit(self._resume, snapshot_id, None)  # page is stored: draft again
        elif event.topic == budget.BUDGET_EVENT:
            self._pool.submit(self.catch_up)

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
