"""Captured PDFs and arXiv links keep their text, title and authors."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from tests.lib_helpers import call, draft_then_done, local_site

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.kernel import Kernel
from studiolo.modules.capture import snapshots
from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import FetchedPage, HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline
from studiolo.storage.document_text import MAX_BYTES as MAX_PDF_BYTES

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


@contextmanager
def _streaming_pdf_site() -> Iterator[str]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.end_headers()
            total = MAX_PDF_BYTES + 1
            sent = 0
            try:
                while sent < total:
                    piece = b"x" * min(65536, total - sent)
                    self.wfile.write(piece)
                    sent += len(piece)
            except (BrokenPipeError, ConnectionResetError):
                return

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


def test_pdf_over_twenty_megabytes_is_refused_while_streaming() -> None:
    fetcher = HttpFetcher(allow_private=True)
    with _streaming_pdf_site() as base, pytest.raises(AppError) as err:
        fetcher.fetch(f"{base}/paper.pdf")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    assert "too large" in err.value.message


ARXIV_ABS_HTML = """<!doctype html><html><head>
<title>[2301.00001] A Study of Paper Capture</title>
<meta name="citation_title" content="A Study of Paper Capture">
<meta name="citation_author" content="Ada Lovelace">
<meta name="citation_author" content="Alan Turing">
</head><body><article><h1 class="title">A Study of Paper Capture</h1>
<div class="authors">Ada Lovelace, Alan Turing</div>
<blockquote class="abstract">Abstract: This paper explains how captured arXiv pages keep
their title and authors in a readable study note.</blockquote></article></body></html>"""


def test_arxiv_abs_page_keeps_title_and_authors() -> None:
    url = "https://arxiv.org/abs/2301.00001"
    page = FetchedPage(url, url, "text/html", ARXIV_ABS_HTML.encode())
    extracted = extract_readable(page)
    assert extracted.title == "A Study of Paper Capture"
    assert extracted.attribution is not None
    assert "Ada Lovelace" in extracted.attribution and "Alan Turing" in extracted.attribution
