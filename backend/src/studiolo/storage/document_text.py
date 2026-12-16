"""The text of an attached PDF, Word, text, Markdown or CSV file, page by page.

A PDF keeps its own pages. The other formats have none, so their text is cut at line or paragraph
ends into pages of about `PAGE_CHARS` characters; every CSV page starts with the header line.

The file is outside content and may be hostile, so the work it can cause is bounded by the limits
below. `MAX_SECONDS` is checked between steps (pages, PDF operations, Word paragraphs and tables):
one step inside a library cannot be interrupted, only kept small by the size limits.
"""

import codecs
import time
import zipfile
from collections.abc import Iterable, Iterator
from io import BytesIO
from pathlib import PurePath
from typing import Any, Literal

from docx import Document
from docx.oxml.ns import qn
from pypdf import PdfReader
from pypdf.errors import LimitReachedError

from studiolo.contracts.errors import AppError, ErrorCode

PAGE_CHARS = 3_000
MAX_BYTES = 20 * 1024 * 1024
MAX_SECONDS = 60.0
# PDF and Word text can be far larger than the file; plain text cannot.
MAX_CHARS = 5_000_000
MAX_PDF_PAGES = 5_000
MAX_PAGE_STREAM_BYTES = 10 * 1024 * 1024  # drawing instructions of one PDF page, decompressed
MAX_DOCX_ENTRIES = 2_000
MAX_DOCX_BYTES = 64 * 1024 * 1024  # all parts of a .docx, decompressed
MAX_DOCX_MARKUP = 2_000_000  # "<" characters in all parts: bounds how many XML nodes are built

_TEXT_SUFFIXES = {".txt", ".md", ".markdown", ".csv"}
_OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"  # a password-protected .docx is an OLE file
_FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"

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

    Raises `DocumentReadError`. A PDF page without text (a scan) is an empty string.
    """
    suffix = PurePath(filename).suffix.lower()
    if suffix not in _TEXT_SUFFIXES | {".pdf", ".docx"}:
        raise DocumentReadError("unsupported")
    if len(data) > MAX_BYTES:
        raise DocumentReadError("too_large")
    deadline = time.monotonic() + MAX_SECONDS
    try:
        if suffix == ".pdf":
            pages = _pdf_pages(data, deadline)
        elif suffix == ".docx":
            pages = _paginate(_docx_blocks(data, deadline))
        else:
            lines = _decode(data).splitlines()
            header = lines.pop(0) if suffix == ".csv" and lines else ""
            pages = _paginate(lines, header)
    except AppError:
        raise
    except LimitReachedError as exc:  # pypdf's own guard against hostile files
        raise DocumentReadError("too_large") from exc
    except Exception as exc:  # a damaged file fails in the libraries in many ways
        raise DocumentReadError("unreadable") from exc
    # Broken files can yield lone surrogates, which cannot be stored or sent.
    return [page.encode("utf-8", "replace").decode("utf-8") for page in pages]


def _check_time(deadline: float) -> None:
    if time.monotonic() > deadline:
        raise DocumentReadError("too_slow")


def _decode(data: bytes) -> str:
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return data.decode("utf-16")
    if b"\x00" in data:
        raise DocumentReadError("unreadable")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", "replace")  # what spreadsheet programs on Windows write


def _paginate(blocks: Iterable[str], header: str = "") -> list[str]:
    """Join blocks into pages of about PAGE_CHARS, cutting only a block that is too long alone."""
    # A huge header would be copied onto every page, so it is then treated as an ordinary line.
    if len(header) > PAGE_CHARS // 2:
        blocks, header = [header, *blocks], ""
    room = PAGE_CHARS - len(header)
    pages: list[str] = []
    current: list[str] = []
    size = 0

    def flush() -> None:
        text = "\n".join(current)
        if text.strip():
            pages.append(f"{header}\n{text}" if header else text)

    for block in blocks:
        for start in range(0, len(block) or 1, room):
            piece = block[start : start + room]
            if current and size + len(piece) > room:
                flush()
                current, size = [], 0
            current.append(piece)
            size += len(piece) + 1
    flush()
    return pages or ([header] if header else [])


def _pdf_pages(data: bytes, deadline: float) -> list[str]:
    reader = PdfReader(BytesIO(data))
    # Many PDFs are encrypted only to restrict printing or copying and open with no password.
    if reader.is_encrypted:
        try:
            opened = reader.decrypt("")
        except Exception as exc:  # an unknown cipher cannot be opened either
            raise DocumentReadError("encrypted") from exc
        if not opened:
            raise DocumentReadError("encrypted")
    if len(reader.pages) > MAX_PDF_PAGES:
        raise DocumentReadError("too_large")

    pages: list[str] = []
    total = 0

    def check() -> None:
        _check_time(deadline)
        if total > MAX_CHARS:
            raise DocumentReadError("too_large")

    def watch(*_: object) -> None:
        check()

    def count(text: str, *_: object) -> None:
        nonlocal total
        total += len(text)
        check()

    for page in reader.pages:
        _check_time(deadline)
        contents = page.get_contents()
        if contents is not None and len(contents.get_data()) > MAX_PAGE_STREAM_BYTES:
            raise DocumentReadError("too_large")
        pages.append(page.extract_text(visitor_operand_before=watch, visitor_text=count).strip())
        # pypdf logs and drops errors raised while it reads a form inside a page, so ask again.
        check()
    return pages


def _docx_blocks(data: bytes, deadline: float) -> Iterator[str]:
    """One string per paragraph and per table row, in document order."""
    if data.startswith(_OLE_MAGIC):
        raise DocumentReadError("encrypted")
    # Any: python-docx's XML elements are lxml objects, which have no type information.
    document: Any = Document(_unpacked(data, deadline))
    body: Any = document.element.body
    total = 0
    for element in _children(body):
        _check_time(deadline)
        if element.tag == qn("w:tbl"):
            blocks = (_row_text(row) for row in _children(element) if row.tag == qn("w:tr"))
        elif element.tag == qn("w:p"):
            blocks = iter((_paragraph_text(element),))
        else:
            continue
        for block in blocks:
            _check_time(deadline)
            total += len(block)
            if total > MAX_CHARS:
                raise DocumentReadError("too_large")
            yield block


def _unpacked(data: bytes, deadline: float) -> BytesIO:
    """Copy a .docx into an uncompressed zip, refusing a zip bomb before anything parses it.

    A zip's stated sizes can lie, and reading a whole entry then inflates far past them, so each
    entry is read only up to its stated size (a lie fails the checksum) and the library is given
    the copy.
    """
    out = BytesIO()
    markup = 0
    with zipfile.ZipFile(BytesIO(data)) as source:
        entries = source.infolist()
        if len(entries) > MAX_DOCX_ENTRIES or sum(e.file_size for e in entries) > MAX_DOCX_BYTES:
            raise DocumentReadError("too_large")
        if len({e.filename for e in entries}) != len(entries):
            raise DocumentReadError("unreadable")
        with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as copy:
            for entry in entries:
                _check_time(deadline)
                if entry.flag_bits & 0x1:
                    raise DocumentReadError("encrypted")
                # Only these two can be inflated a limited amount at a time.
                if entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    raise DocumentReadError("unreadable")
                with source.open(entry) as part:
                    content = part.read(entry.file_size)
                markup += content.count(b"<")
                if markup > MAX_DOCX_MARKUP:
                    raise DocumentReadError("too_large")
                copy.writestr(entry.filename, content)
    out.seek(0)
    return out


def _children(element: Any) -> Iterator[Any]:
    """Yield child elements, looking through content controls and tracked insertions."""
    wrappers = {qn(f"w:{name}") for name in ("sdt", "sdtContent", "customXml", "ins", "moveTo")}
    for child in element.iterchildren():
        if child.tag in wrappers:
            yield from _children(child)
        else:
            yield child


def _paragraph_text(paragraph: Any) -> str:
    """Text of every run, including links and tracked insertions; deleted and moved text is not."""
    skipped = (_FALLBACK, qn("w:moveFrom"))  # second copies of text that is already there
    return "".join(
        run.text
        for run in paragraph.iter(qn("w:r"))
        if next(run.iterancestors(*skipped), None) is None
    )


def _row_text(row: Any) -> str:
    """One table row as `cell | cell`; a table inside a cell stays in that cell."""
    cells: list[str] = []
    for cell in _children(row):
        if cell.tag == qn("w:tc"):
            texts = (_paragraph_text(p) for p in cell.iter(qn("w:p")))
            cells.append(" ".join(text for text in texts if text))
    return " | ".join(cells)
