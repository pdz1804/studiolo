"""Failed captures: step and plain reason, retry, dismiss, and the events the inbox hears."""

import inspect
import logging
from collections.abc import Callable

import httpx
import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from tests.lib_helpers import ARTICLE_HTML, call, draft_then_done, scripted_model
from tests.test_capture_distill import _snapshot

from studiolo.agents import distiller
from studiolo.agents.distiller import run_distill
from studiolo.contracts.capture import CaptureStatus
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import Event, Kernel
from studiolo.modules.capture import failures
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline

PUBLIC_IP = "93.184.216.34"
URL = "http://site.test/article"
ARTICLE = ARTICLE_HTML.encode()


def _site(handler: Callable[[httpx.Request], httpx.Response], addresses: list[list[str]]):
    """A fetcher over a mock transport; each fetch resolves to the next address list."""
    queue = list(addresses)

    def resolve(_host: str, _port: int) -> list[str]:
        return queue.pop(0) if len(queue) > 1 else queue[0]

    return HttpFetcher(resolver=resolve, transport=httpx.MockTransport(handler))


def _page(_request: httpx.Request) -> httpx.Response:
    return httpx.Response(200, content=ARTICLE, headers={"content-type": "text/html"})


def _submit(kernel: Kernel, url: str = URL):
    return call(kernel, "capture.submit", {"url": url}).snapshot_id


def _run(kernel: Kernel, fetcher: HttpFetcher, model_factory=draft_then_done) -> CaptureStatus:
    pipeline = CapturePipeline(kernel, fetcher, model_factory)
    return pipeline.process(_submit(kernel))


def _failed(status: CaptureStatus, step: str, code: str) -> None:
    assert status.status == "failed"
    assert (status.failed_step, status.failure_code) == (step, code)
    assert status.failed_at is not None and status.attempts == 1 and not status.dismissed
    assert (
        status.error is not None
        and status.error
        == failures.failure(
            code, status=int(status.error.split("(")[1][:3]) if code == "http_error" else None
        ).reason
    )


def _events(kernel: Kernel) -> list[Event]:
    seen: list[Event] = []
    kernel.bus.subscribe(seen.append)
    return seen


# --- each failing step gets its own code and a plain reason --------------------------------------


def test_blocked_address_fails_the_fetch_step(kernel: Kernel) -> None:
    fetcher = _site(_page, [["127.0.0.1"]])
    status = _run(kernel, fetcher)
    _failed(status, "fetch", "blocked_address")
    assert status.error == "That address is on your own network, so Studiolo won't fetch it."


def test_refused_connection_hides_the_internal_address(
    kernel: Kernel, caplog: pytest.LogCaptureFixture
) -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused to 10.9.8.7:443", request=request)

    with caplog.at_level(logging.WARNING):
        status = _run(kernel, _site(refuse, [[PUBLIC_IP]]))
    _failed(status, "fetch", "connection_refused")
    assert status.error == "The site refused the connection."
    assert "10.9.8.7" not in (status.error or "") and PUBLIC_IP not in (status.error or "")


def test_timeout_dns_and_http_errors(kernel: Kernel) -> None:
    def slow(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    _failed(_run(kernel, _site(slow, [[PUBLIC_IP]])), "fetch", "timeout")

    def nowhere(_host: str, _port: int) -> list[str]:
        raise AppError(ErrorCode.FETCH_FAILED, "plain resolver error from a test double")

    plain = HttpFetcher(resolver=nowhere, transport=httpx.MockTransport(_page))
    status = _run(kernel, plain)  # an uncoded AppError still lands in a fetch bucket
    assert (status.failed_step, status.failure_code) == ("fetch", "fetch_failed")

    missing = _run(kernel, _site(lambda _r: httpx.Response(404), [[PUBLIC_IP]]))
    assert (missing.failed_step, missing.failure_code) == ("fetch", "http_error")
    assert "404" in (missing.error or "")


def test_page_without_text_fails_the_extract_step(kernel: Kernel) -> None:
    def empty(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=b"<html><body></body></html>", headers={"content-type": "text/html"}
        )

    status = _run(kernel, _site(empty, [[PUBLIC_IP]]))
    _failed(status, "extract", "no_readable_text")
    assert status.error == "The page had no readable text."


def test_extract_crash_is_reported_as_extract_and_logged(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def boom(_page: object) -> None:
        raise RuntimeError("trafilatura exploded at /home/secret/path")

    monkeypatch.setattr("studiolo.modules.capture.pipeline.extract_readable", boom)
    with caplog.at_level(logging.ERROR):
        status = _run(kernel, _site(_page, [[PUBLIC_IP]]))
    assert (status.failed_step, status.failure_code) == ("extract", "extract_internal")
    assert "secret" not in (status.error or "")
    assert "exploded" in caplog.text  # the raw detail is in the server log


def test_no_model_is_waiting_for_model(kernel: Kernel) -> None:
    def no_model():
        raise AppError(ErrorCode.MODEL_UNAVAILABLE, "set STUDIOLO_FAST_MODEL to something")

    status = _run(kernel, _site(_page, [[PUBLIC_IP]]), no_model)
    _failed(status, "waiting_for_model", "model_unavailable")
    assert status.error == "No drafting model is set up. Add one in Settings, then retry."
    assert status.run_id is not None  # the run log still says why


def test_model_error_and_missing_draft_fail_the_distill_step(kernel: Kernel) -> None:
    def broken(_messages: list[ModelMessage], _n: int) -> ModelResponse:
        raise RuntimeError("provider said no for key sk-secret at api.internal.example")

    status = _run(kernel, _site(_page, [[PUBLIC_IP]]), lambda: scripted_model(broken))
    _failed(status, "distill", "model_error")
    assert "sk-secret" not in (status.error or "") and "internal" not in (status.error or "")
    assert status.draft_ids == []

    silent = scripted_model(lambda _m, _n: ModelResponse(parts=[TextPart("no tool, sorry")]))
    again = _run(kernel, _site(_page, [[PUBLIC_IP]]), lambda: silent)
    _failed(again, "distill", "no_draft")


def test_a_run_that_saved_a_draft_is_not_a_failed_capture(kernel: Kernel) -> None:
    def loop(_messages: list[ModelMessage], n: int) -> ModelResponse:
        args = {"title": f"Again {n}", "body": "x", "tags": []}
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    status = _run(kernel, _site(_page, [[PUBLIC_IP]]), lambda: scripted_model(loop))
    assert status.status == "fetched" and len(status.draft_ids) == 1
    assert status.failed_step is None
    assert call(kernel, "capture.list", {}).captures == []


def test_distiller_error_prefixes_are_still_the_ones_we_classify(kernel: Kernel) -> None:
    """The classifier reads the Distiller's error text, so pin that text to the real thing."""

    def loop(_messages: list[ModelMessage], n: int) -> ModelResponse:
        args = {"title": f"Again {n}", "body": "x", "tags": []}
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    budget = run_distill(kernel, _snapshot(kernel), scripted_model(loop), "fast")
    assert budget.status is RunStatus.FAILED
    assert failures.from_distill_error(budget.error).code == "budget_exceeded"

    silent = scripted_model(lambda _m, _n: ModelResponse(parts=[TextPart("no tool")]))
    nothing = run_distill(kernel, _snapshot(kernel), silent, "fast")
    assert failures.from_distill_error(nothing.error).code == "no_draft"

    # UnexpectedModelBehavior is hard to provoke with a scripted model; pin its wording at source.
    assert f'f"{failures.DISTILL_MISBEHAVED_PREFIX}: {{exc}}"' in inspect.getsource(distiller)
    assert failures.from_distill_error("the model misbehaved: x").code == "model_misbehaved"


# --- retry, dismiss, list ------------------------------------------------------------------------


def test_retry_a_fetch_failure_runs_the_whole_fetch_again_and_counts_the_attempt(
    kernel: Kernel,
) -> None:
    calls = {"n": 0}

    def flaky(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ConnectError("down", request=request)
        return _page(request)

    pipeline = CapturePipeline(kernel, _site(flaky, [[PUBLIC_IP]]), draft_then_done)
    sid = _submit(kernel)
    first = pipeline.process(sid)
    assert first.failure_code == "connection_refused"
    seen = _events(kernel)

    retried = call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    assert retried.status == "queued" and retried.attempts == 2 and retried.failed_step is None
    assert retried.error is None
    again = call(kernel, "capture.retry", {"snapshot_id": str(sid)})  # a double click
    assert again.attempts == 2 and again.status == "queued"
    assert [e.topic for e in seen] == ["capture.retried"]  # one event, not two
    assert seen[0].payload == {"snapshot_id": str(sid), "step": "fetch"}

    done = pipeline.process(sid)  # what the worker does on the event
    assert done.status == "fetched" and len(done.draft_ids) == 1 and done.attempts == 2
    assert call(kernel, "capture.list", {}).captures == []
    after = call(kernel, "capture.retry", {"snapshot_id": str(sid)})  # nothing left to retry
    assert after.attempts == 2 and after.status == "fetched"


def test_retry_runs_the_address_check_again(kernel: Kernel) -> None:
    """First the name resolves to a public address and the site is down; the second time DNS
    points at loopback. The retry must be refused, not trusted because the first hop passed."""

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    fetcher = _site(down, [[PUBLIC_IP], ["127.0.0.1"]])
    pipeline = CapturePipeline(kernel, fetcher, draft_then_done)
    sid = _submit(kernel)
    assert pipeline.process(sid).failure_code == "connection_refused"
    call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    second = pipeline.process(sid)
    assert (second.failed_step, second.failure_code) == ("fetch", "blocked_address")
    assert second.attempts == 2 and second.draft_ids == []


def test_retry_a_distill_failure_keeps_the_page_and_drafts(kernel: Kernel) -> None:
    fetches = {"n": 0}

    def counting(request: httpx.Request) -> httpx.Response:
        fetches["n"] += 1
        return _page(request)

    models = [
        scripted_model(lambda _m, _n: ModelResponse(parts=[TextPart("no tool, sorry")])),
        draft_then_done(),
    ]
    pipeline = CapturePipeline(kernel, _site(counting, [[PUBLIC_IP]]), lambda: models.pop(0))
    sid = _submit(kernel)
    assert pipeline.process(sid).failure_code == "no_draft"

    seen = _events(kernel)
    retried = call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    assert retried.status == "fetched" and retried.run_id is None and retried.attempts == 2
    assert seen[0].payload["step"] == "distill"
    pipeline.resume(sid)
    final = call(kernel, "capture.get", {"snapshot_id": str(sid)})
    assert final.status == "fetched" and len(final.draft_ids) == 1 and final.failed_step is None
    assert fetches["n"] == 1  # the stored page was reused, not fetched again


def test_retry_unknown_id_is_not_found(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err:
        call(kernel, "capture.retry", {"snapshot_id": "00000000-0000-0000-0000-000000000001"})
    assert err.value.code is ErrorCode.NOT_FOUND


def test_dismiss_hides_it_and_undismiss_brings_it_back(kernel: Kernel) -> None:
    sid = _run(kernel, _site(lambda _r: httpx.Response(500), [[PUBLIC_IP]])).snapshot_id
    seen = _events(kernel)
    ids = lambda filter_: [  # noqa: E731
        str(c.snapshot_id) for c in call(kernel, "capture.list", {"filter": filter_}).captures
    ]
    assert ids("failed") == [str(sid)] and ids("dismissed") == []

    hidden = call(kernel, "capture.dismiss", {"snapshot_id": str(sid)})
    assert hidden.dismissed and hidden.status == "failed"
    call(kernel, "capture.dismiss", {"snapshot_id": str(sid)})  # idempotent
    assert ids("failed") == [] and ids("dismissed") == [str(sid)]

    shown = call(kernel, "capture.undismiss", {"snapshot_id": str(sid)})
    assert not shown.dismissed and ids("failed") == [str(sid)]
    assert [e.topic for e in seen] == ["capture.dismissed", "capture.undismissed"]


def test_only_failed_captures_can_be_dismissed(kernel: Kernel) -> None:
    ok = _run(kernel, _site(_page, [[PUBLIC_IP]]))
    with pytest.raises(AppError) as err:
        call(kernel, "capture.dismiss", {"snapshot_id": str(ok.snapshot_id)})
    assert err.value.code is ErrorCode.CONFLICT


def test_failure_emits_the_step_code_and_reason_but_no_raw_detail(kernel: Kernel) -> None:
    seen = _events(kernel)
    _run(kernel, _site(lambda _r: httpx.Response(503), [[PUBLIC_IP]]))
    failed = [e for e in seen if e.topic == "capture.failed"]
    assert len(failed) == 1
    payload = failed[0].payload
    assert payload["step"] == "fetch" and payload["code"] == "http_error"
    assert "503" in str(payload["reason"]) and PUBLIC_IP not in str(payload)


def test_dismissed_failure_returns_when_retried_and_fails_again(kernel: Kernel) -> None:
    pipeline = CapturePipeline(kernel, _site(lambda _r: httpx.Response(500), [[PUBLIC_IP]]))
    sid = _submit(kernel)
    pipeline.process(sid)
    call(kernel, "capture.dismiss", {"snapshot_id": str(sid)})
    call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    again = pipeline.process(sid)
    assert again.status == "failed" and not again.dismissed and again.attempts == 2


# --- claim, one-query list, TLS ---------------------------------------------------------------


def _no_draft_model():
    return scripted_model(lambda _m, _n: ModelResponse(parts=[TextPart("no tool, sorry")]))


def test_tls_failure_has_its_own_reason(kernel: Kernel) -> None:
    import ssl

    def bad_cert(request: httpx.Request) -> httpx.Response:
        err = httpx.ConnectError("handshake failed", request=request)
        err.__cause__ = ssl.SSLError("certificate verify failed")
        raise err

    status = _run(kernel, _site(bad_cert, [[PUBLIC_IP]]))
    _failed(status, "fetch", "tls_failed")
    assert status.error == "The site's secure connection could not be set up."


def test_distill_step_is_claimed_so_it_never_runs_twice(kernel: Kernel) -> None:
    from studiolo.modules.capture import snapshots

    stuck = CapturePipeline(kernel, _site(_page, [[PUBLIC_IP]]), _no_draft_model)
    sid = _submit(kernel)
    assert stuck.process(sid).failure_code == "no_draft"
    call(kernel, "capture.retry", {"snapshot_id": str(sid)})
    with kernel.uow() as uow:
        assert snapshots.claim_distill(uow.session, sid) is True  # the first worker
    with kernel.uow() as uow:
        assert snapshots.claim_distill(uow.session, sid) is False  # the second worker

    calls = {"n": 0}

    def counted():
        calls["n"] += 1
        return draft_then_done()

    pipeline = CapturePipeline(kernel, _site(_page, [[PUBLIC_IP]]), counted)
    pipeline.resume(sid)
    assert calls["n"] == 0  # refused: someone else owns the step
    with kernel.uow() as uow:
        snapshots.release_distill(uow.session, sid)
    pipeline.resume(sid)
    assert calls["n"] == 1
    assert len(call(kernel, "capture.get", {"snapshot_id": str(sid)}).draft_ids) == 1
    pipeline.resume(sid)
    assert calls["n"] == 1  # it has a draft now: nothing left to do


def test_list_is_one_query_and_reports_every_failure(kernel: Kernel) -> None:
    from sqlalchemy import event

    pipeline = CapturePipeline(kernel, _site(lambda _r: httpx.Response(500), [[PUBLIC_IP]]))
    for n in range(5):
        pipeline.process(_submit(kernel, f"http://site.test/{n}"))
    seen: list[str] = []

    def record(_c, _cur, statement, *_a):
        seen.append(statement)

    event.listen(kernel.db.engine, "before_cursor_execute", record)
    try:
        out = call(kernel, "capture.list", {})
    finally:
        event.remove(kernel.db.engine, "before_cursor_execute", record)
    assert out.total == len(out.captures) == 5
    assert len([s for s in seen if "source_snapshots" in s]) == 1
