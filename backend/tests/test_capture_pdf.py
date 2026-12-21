"""Captured PDFs and arXiv links keep their text, title and authors."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from uuid import uuid4

import pytest
from pypdf import PdfReader, PdfWriter
from sqlalchemy import text
from tests.lib_helpers import call, draft_then_done, local_site

from studiolo.agents.distiller import MAX_SOURCE_CHARS, DistillSource, build_prompt
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.kernel import Kernel
from studiolo.modules.capture import failures, snapshots
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline
from studiolo.storage import document_text
from studiolo.storage.document_text import MAX_BYTES as MAX_PDF_BYTES
from studiolo.storage.document_text import MAX_TITLE_CHARS, read_document

PDF_TITLE = "A Study of Paper Capture"
PDF_TEXT = "This paper explains how captured PDF files become searchable study notes."


def _pdf(title: str, text: str) -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Title (%s) >>" % title.encode(),
    ]
    pdf, offsets = bytearray(b"%PDF-1.4\n"), [0]
    for number, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    table = len(pdf)
    pdf += b"xref\n0 %d\n0000000000 65535 f \n" % len(offsets)
    pdf += b"".join(b"%010d 00000 n \n" % offset for offset in offsets[1:])
    pdf += b"trailer\n<< /Size %d /Root 1 0 R /Info 6 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(offsets),
        table,
    )
    return bytes(pdf)


def _encrypted(pdf: bytes) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(pdf)))
    writer.encrypt(user_password="secret", owner_password="owner")
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


def _capture(kernel: Kernel, pages: dict[str, tuple[str, bytes]], path: str):
    with local_site(pages) as base:
        queued = call(kernel, "capture.submit", {"url": f"{base}{path}"})
        pipeline = CapturePipeline(
            kernel, HttpFetcher(allow_private=True), lambda: draft_then_done()
        )
        return pipeline.process(queued.snapshot_id)


def test_pdf_link_captures_text_and_title(kernel: Kernel) -> None:
    pages = {"/pdf/2301.00001": ("application/pdf", _pdf(PDF_TITLE, PDF_TEXT))}
    with local_site(pages) as base:
        queued = call(kernel, "capture.submit", {"url": f"{base}/pdf/2301.00001"})
        pipeline = CapturePipeline(
            kernel, HttpFetcher(allow_private=True), lambda: draft_then_done()
        )
        status = pipeline.process(queued.snapshot_id)
    assert status.status == "fetched"
    assert status.title == PDF_TITLE
    with kernel.uow(write=False) as uow:
        _, _, title, content = snapshots.load_content(uow.session, status.snapshot_id)
    assert title == PDF_TITLE
    assert PDF_TEXT in content


def test_pdf_metadata_title_is_capped() -> None:
    title = "T" * (MAX_TITLE_CHARS * 4)
    pages, read_title = read_document(_pdf(title, PDF_TEXT), "paper.pdf")
    assert PDF_TEXT in pages[0]
    assert read_title == title[:MAX_TITLE_CHARS]


def test_distill_prompt_caps_the_title() -> None:
    huge_title = "T" * (MAX_SOURCE_CHARS * 2)
    huge_text = "x" * (MAX_SOURCE_CHARS * 2)
    source = DistillSource(uuid4(), "http://example.test/a", huge_title, huge_text)
    prompt = build_prompt(source)
    assert huge_title[:MAX_SOURCE_CHARS] in prompt
    assert huge_title[: MAX_SOURCE_CHARS + 1] not in prompt
    assert huge_text[:MAX_SOURCE_CHARS] in prompt
    assert huge_text[: MAX_SOURCE_CHARS + 1] not in prompt
    assert len(prompt) < 2 * MAX_SOURCE_CHARS + 500


@pytest.mark.parametrize(
    ("case", "failure_code", "expected"),
    [
        ("encrypted", "document_encrypted", "password"),
        ("damaged", "document_unreadable", "damaged"),
        ("slow", "document_too_slow", "took too long"),
        ("pages", "document_too_large", "too large"),
    ],
)
def test_pdf_reader_failures_map_to_the_extract_step(
    kernel: Kernel,
    monkeypatch: pytest.MonkeyPatch,
    case: str,
    failure_code: str,
    expected: str,
) -> None:
    data = _pdf(PDF_TITLE, PDF_TEXT)
    if case == "encrypted":
        data = _encrypted(data)
    elif case == "damaged":
        data = b"not a pdf at all"
    elif case == "slow":
        monkeypatch.setattr(document_text, "MAX_SECONDS", -1.0)
    else:
        monkeypatch.setattr(document_text, "MAX_PDF_PAGES", 0)
    status = _capture(kernel, {"/paper.pdf": ("application/pdf", data)}, "/paper.pdf")
    assert status.status == "failed"
    assert (status.failed_step, status.failure_code) == ("extract", failure_code)
    assert status.error == failures.failure(failure_code).reason
    assert expected in (status.error or "")


def test_pdf_between_five_and_twenty_megabytes_is_accepted() -> None:
    body = _pdf(PDF_TITLE, PDF_TEXT) + b"\n%" + b"x" * (5 * 1024 * 1024)
    with local_site({"/large.pdf": ("application/pdf", body)}) as base:
        page = HttpFetcher(allow_private=True).fetch(f"{base}/large.pdf")
    assert page.content_type == "application/pdf"
    assert page.body == body
    assert len(page.body) > 5 * 1024 * 1024


@contextmanager
def _declared_pdf_site(length: int) -> Iterator[str]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(length))
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_pdf_with_declared_length_over_the_cap_is_refused_before_its_body() -> None:
    fetcher = HttpFetcher(allow_private=True)
    with _declared_pdf_site(MAX_PDF_BYTES + 1) as base, pytest.raises(AppError) as err:
        fetcher.fetch(f"{base}/paper.pdf")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    assert "too large" in err.value.message


@contextmanager
def _streaming_pdf_site(total: int) -> Iterator[tuple[str, list[int], threading.Event]]:
    sent = [0]
    finished = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.end_headers()
            try:
                while sent[0] < total:
                    piece = b"x" * min(65536, total - sent[0])
                    self.wfile.write(piece)
                    sent[0] += len(piece)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                finished.set()

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", sent, finished
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_pdf_over_twenty_megabytes_is_refused_while_streaming() -> None:
    total = MAX_PDF_BYTES * 5
    fetcher = HttpFetcher(allow_private=True)
    with _streaming_pdf_site(total) as (base, sent, finished):
        with pytest.raises(AppError) as err:
            fetcher.fetch(f"{base}/paper.pdf")
        assert finished.wait(timeout=5)
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    assert "too large" in err.value.message
    assert MAX_PDF_BYTES < sent[0] < total // 2


ARXIV_ABS_HTML = """<!doctype html><html><head>
<title>[2301.00001] A Study of Paper Capture</title>
<meta name="citation_title" content="A Study of Paper Capture">
<meta name="citation_author" content="Ada Lovelace">
<meta name="citation_author" content="Alan Turing">
</head><body><article><h1 class="title">A Study of Paper Capture</h1>
<div class="authors">Ada Lovelace, Alan Turing</div>
<blockquote class="abstract">Abstract: This paper explains how captured arXiv pages keep
their title and authors in a readable study note.</blockquote></article></body></html>"""


def test_arxiv_abs_page_keeps_title_and_authors(kernel: Kernel) -> None:
    pages = {"/abs/2301.00001": ("text/html", ARXIV_ABS_HTML.encode())}
    status = _capture(kernel, pages, "/abs/2301.00001")
    assert status.status == "fetched"
    assert status.title == "A Study of Paper Capture"
    with kernel.uow(write=False) as uow:
        attribution = uow.session.execute(
            text("SELECT attribution FROM source_snapshots WHERE id = :i"),
            {"i": str(status.snapshot_id)},
        ).scalar_one()
    assert attribution is not None
    assert "Ada Lovelace" in attribution and "Alan Turing" in attribution
