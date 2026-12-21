"""The text of an attached PDF, Word, text, Markdown or CSV file, page by page.

A PDF keeps its own pages. The other formats have none, so their text is cut at line, paragraph or
CSV record ends into pages of about `PAGE_CHARS` characters; every CSV page starts with the header.

The file is outside content and may be hostile. The libraries that parse it can spend any amount of
time and memory inside a single call, so `read_pages` parses in a child process
(`document_extract`) that is capped at `MAX_MEMORY` and killed after `MAX_SECONDS`. The other
limits below refuse a file early, with a clearer reason.

Each reading child may take `MAX_MEMORY`, so at most `MAX_READS` run at once; the rest wait.
"""

import json
import subprocess
import sys
import threading
from pathlib import PurePath
from typing import Literal, get_args

from studiolo.contracts.errors import AppError, ErrorCode

PAGE_CHARS = 3_000
MAX_BYTES = 20 * 1024 * 1024
MAX_SECONDS = 60.0
MAX_READS = 2
MAX_MEMORY = 1024 * 1024 * 1024  # of the reading process
# PDF and Word text can be far larger than the file; plain text cannot.
MAX_CHARS = 5_000_000
MAX_PDF_PAGES = 5_000
MAX_PAGE_STREAM_BYTES = 10 * 1024 * 1024  # drawing instructions of one PDF page, decompressed
MAX_TITLE_CHARS = 500  # a PDF's metadata title is shown and sent to the Distiller
MAX_DOCX_ENTRIES = 2_000
MAX_DOCX_BYTES = 64 * 1024 * 1024  # all parts of a .docx, decompressed
MAX_DOCX_MARKUP = 2_000_000  # "<" characters in all parts: bounds how many XML nodes are built
MAX_DOCX_TAG_BYTES = 64 * 1024  # one XML tag; many attributes on one tag parse in quadratic time

# Sent to the child process, so that it works to the same numbers as this one.
LIMITS = (
    "PAGE_CHARS",
    "MAX_BYTES",
    "MAX_SECONDS",
    "MAX_MEMORY",
    "MAX_CHARS",
    "MAX_PDF_PAGES",
    "MAX_PAGE_STREAM_BYTES",
    "MAX_TITLE_CHARS",
    "MAX_DOCX_ENTRIES",
    "MAX_DOCX_BYTES",
    "MAX_DOCX_MARKUP",
    "MAX_DOCX_TAG_BYTES",
)
CHILD_FLAG = "--read-document"  # how the frozen app is asked to be the child process
_CHILD_MODULE = "studiolo.storage.document_extract"
_SUFFIXES = {".pdf", ".docx", ".txt", ".md", ".markdown", ".csv"}
_reading = threading.BoundedSemaphore(MAX_READS)

Reason = Literal["unsupported", "unreadable", "encrypted", "too_large", "too_slow"]
_MESSAGES: dict[Reason, str] = {
    "unsupported": "this type of file cannot be read",
    "unreadable": "the file is damaged or is not the type its name says",
    "encrypted": "the file is protected by a password",
    "too_large": "the file holds more than can be read",
    "too_slow": "the file took too long to read",
}


class DocumentReadError(AppError):
    """A file whose text could not be read; `reason` says why."""

    def __init__(self, reason: Reason) -> None:
        """Create the error with the safe message for `reason`."""
        super().__init__(ErrorCode.INVALID_INPUT, _MESSAGES[reason])
        self.reason: Reason = reason


def read_pages(data: bytes, filename: str) -> list[str]:
    """Return the text of each page. The type comes from the file name's ending.

    Raises `DocumentReadError`. A PDF page without text (a scan) is an empty string. Blocks for as
    long as the reading takes, and before that while `MAX_READS` others are reading, so call it
    from a worker thread.
    """
    return read_document(data, filename)[0]


def read_document(data: bytes, filename: str) -> tuple[list[str], str | None]:
    """Return the pages and the document's own title (a PDF's metadata title), if any.

    Raises `DocumentReadError`. Blocks like `read_pages`.
    """
    suffix = PurePath(filename).suffix.lower()
    if suffix not in _SUFFIXES:
        raise DocumentReadError("unsupported")
    if len(data) > MAX_BYTES:
        raise DocumentReadError("too_large")
    request = {"suffix": suffix, "limits": {name: globals()[name] for name in LIMITS}}
    # A frozen app has no Python to run a module with, so it is asked to start as the child.
    target = [CHILD_FLAG] if getattr(sys, "frozen", False) else ["-I", "-m", _CHILD_MODULE]
    if not _reading.acquire(timeout=MAX_SECONDS):
        raise DocumentReadError("too_slow")
    try:
        child = subprocess.run(
            [sys.executable, *target],
            input=json.dumps(request).encode() + b"\n" + data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,  # a hostile file can make the libraries warn without end
            timeout=MAX_SECONDS,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise DocumentReadError("too_slow") from exc
    finally:
        _reading.release()
    try:
        answer = json.loads(child.stdout)
        if "pages" in answer:
            title = answer.get("title")
            pages = [str(page) for page in answer["pages"]]
            return pages, str(title) if isinstance(title, str) and title else None
        reason: Reason = answer["reason"]
        cause = str(answer.get("cause", ""))
    except (ValueError, KeyError, TypeError) as exc:  # it crashed before it could answer
        stopped = RuntimeError(f"the reader stopped with code {child.returncode}: {exc}")
        raise DocumentReadError("unreadable") from stopped
    if reason not in get_args(Reason):
        reason = "unreadable"
    raise DocumentReadError(reason) from (RuntimeError(cause) if cause else None)
