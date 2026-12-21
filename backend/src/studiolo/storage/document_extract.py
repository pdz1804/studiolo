"""Parses one document; `document_text.read_pages` runs this module as a capped child process.

Standard input is a JSON request on the first line, then the file. Standard output is one JSON
object: `{"pages": [...]}` with an optional `title`, or `{"reason": ..., "cause": ...}` for a file
that cannot be read.
"""

import codecs
import contextlib
import csv
import io
import json
import logging
import math
import re
import sys
import time
import zipfile
from collections.abc import Generator, Iterable, Iterator
from io import BytesIO
from typing import Any

from docx import Document
from docx.opc.packuri import PackURI
from docx.opc.pkgreader import _ContentTypeMap  # pyright: ignore[reportPrivateUsage]
from docx.oxml.ns import qn
from pypdf import PdfReader
from pypdf.errors import LimitReachedError

from studiolo.contracts.errors import AppError
from studiolo.storage import document_text as limits
from studiolo.storage.document_text import DocumentReadError
from studiolo.storage.process_limits import limit_process

_CONTENT_TYPES = "[Content_Types].xml"
# Content types the library never parses; these often name a document type.
_BYTE_TYPES = ("image/", "text/html", "application/xhtml+xml")
_OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"  # a password-protected .docx is an OLE file
_MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
_FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
_WRAPPERS = frozenset(qn(f"w:{n}") for n in ("sdt", "sdtContent", "customXml", "ins", "moveTo"))
_PARAGRAPH, _RUN, _MOVED_AWAY = qn("w:p"), qn("w:r"), qn("w:moveFrom")
_TEXT_TAGS = frozenset((qn("w:t"), f"{_MATH}t"))
_MARK_TAGS = {qn("w:tab"): "\t", qn("w:br"): "\n", qn("w:cr"): "\n", qn("w:noBreakHyphen"): "-"}
# pypdf logs, and then drops the text, when a form inside a page is over one of its limits.
# An empty reason after the form's name is how a MemoryError shows up.
_DROPPED_FOR_A_LIMIT = re.compile(r"(?i)maximum|exceed|limit|XFormObject \S+: $")
_EBCDIC_XML = b"\x4c\x6f\xa7\x94"
# A byte-order mark, or "<?" without one; the codec; and the byte order as a declaration names it.
_UTF16_STARTS = (
    (codecs.BOM_UTF16_LE, "utf-16-le", b"le"),
    (codecs.BOM_UTF16_BE, "utf-16-be", b"be"),
    (b"<\x00?\x00", "utf-16-le", b"le"),
    (b"\x00<\x00?", "utf-16-be", b"be"),
)
_SPACE = b" \t\r\n"  # what XML counts as white space
_DECLARES = re.compile(rb"[ \t\r\n]*<\?xml[ \t\r\n?]")
# The whole XML declaration, so that nothing in it can be read two ways.
_DECLARATION = re.compile(
    rb"""<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(?:"1\.[0-9]+"|'1\.[0-9]+')"""
    rb"""(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])(?P<encoding>[A-Za-z0-9._-]+)\1)?"""
    rb"""(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?"""
    rb"""[ \t\r\n]*\?>"""
)
_MAX_DECLARATION = 200  # bytes; Word's is under 60
# Everything from "<" up to the ">" that closes the tag; quoted values may hold ">".
_TAG_BODY = re.compile(rb"""(?:[^>"']|"[^"]*"|'[^']*')*+""")
_QUOTED_VALUE = re.compile(rb""""[^"]*"|'[^']*'""")


def extract_pages(data: bytes, suffix: str) -> list[str]:
    """Return the pages of a file of type `suffix`, in this process.

    Only the child process and the tests call this: nothing here can stop a library that runs on.
    """
    return extract_document(data, suffix)[0]


def extract_document(data: bytes, suffix: str) -> tuple[list[str], str | None]:
    """Return the pages and the file's own title (a PDF's metadata title)."""
    deadline = time.monotonic() + limits.MAX_SECONDS
    with _memory_watch() as ran_out:
        try:
            title, pages = _parse(data, suffix, deadline)
        except AppError:
            raise
        except (LimitReachedError, MemoryError) as exc:  # pypdf's guard, or the memory cap
            raise DocumentReadError("too_large") from exc
        except Exception as exc:  # a damaged file fails in the libraries in many ways
            raise DocumentReadError("too_large" if ran_out[0] else "unreadable") from exc
        # A library may catch the MemoryError and carry on without the text it was reading.
        if ran_out[0]:
            raise DocumentReadError("too_large")
    # Broken files can yield lone surrogates, which cannot be stored or sent.
    clean_title = title.encode("utf-8", "replace").decode("utf-8").strip() if title else None
    if clean_title:
        clean_title = clean_title[: limits.MAX_TITLE_CHARS].strip() or None
    return [page.encode("utf-8", "replace").decode("utf-8") for page in pages], clean_title or None


@contextlib.contextmanager
def _memory_watch() -> Generator[list[bool]]:
    """Note whether a MemoryError was raised anywhere, including one that was caught again."""
    seen = [False]  # set in place, which needs no memory
    monitoring = sys.monitoring

    def raised(_code: object, _offset: int, error: BaseException) -> None:
        if isinstance(error, MemoryError):
            seen[0] = True

    tool = monitoring.PROFILER_ID
    monitoring.use_tool_id(tool, "studiolo-memory")
    try:
        monitoring.register_callback(tool, monitoring.events.RAISE, raised)
        monitoring.set_events(tool, monitoring.events.RAISE)
        yield seen
    finally:
        monitoring.set_events(tool, monitoring.events.NO_EVENTS)
        monitoring.register_callback(tool, monitoring.events.RAISE, None)
        monitoring.free_tool_id(tool)


def _parse(data: bytes, suffix: str, deadline: float) -> tuple[str | None, list[str]]:
    if suffix == ".pdf":
        return _pdf_pages(data, deadline)
    if suffix == ".docx":
        return None, _paginate(_docx_blocks(data, deadline))
    if suffix == ".csv":
        records = _csv_records(_decode(data))
        return None, _paginate(records[1:], records[0] if records else "")
    return None, _paginate(_decode(data).splitlines())


def _check_time(deadline: float) -> None:
    if time.monotonic() > deadline:
        raise DocumentReadError("too_slow")


def _decode(data: bytes) -> str:
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return data.decode("utf-16")
    if b"\x00" in data:
        raise DocumentReadError("unreadable")
    text = data.decode("utf-8-sig", "replace")
    bad = text.count("�")
    if bad:
        outside_ascii = len(text) - len(text.encode("ascii", "ignore"))
        # A few stray bytes must not turn a UTF-8 file into mojibake.
        if outside_ascii - bad <= bad:
            return data.decode("cp1252", "replace")  # what spreadsheet programs on Windows write
    return text


def _csv_records(text: str) -> list[str]:
    """Split CSV text into records as written; a quoted field may run over several lines."""
    csv.field_size_limit(limits.MAX_BYTES)
    lines = io.StringIO(text, newline="").readlines()
    reader = csv.reader(lines)
    records: list[str] = []
    start = 0
    for _ in reader:
        records.append("".join(lines[start : reader.line_num]).rstrip("\r\n"))
        start = reader.line_num
    return records


def _paginate(blocks: Iterable[str], header: str = "") -> list[str]:
    """Join blocks into pages of about PAGE_CHARS, cutting only a block that is too long alone."""
    # A huge header would be copied onto every page, so it is then treated as an ordinary block.
    if len(header) > limits.PAGE_CHARS // 2:
        blocks, header = [header, *blocks], ""
    room = limits.PAGE_CHARS - len(header)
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


class _DroppedText(logging.Handler):
    """Notes whether pypdf left text out because of one of its limits."""

    def __init__(self) -> None:
        super().__init__()
        self.seen = False

    def emit(self, record: logging.LogRecord) -> None:
        self.seen = self.seen or bool(_DROPPED_FOR_A_LIMIT.search(record.getMessage()))


def _pdf_pages(data: bytes, deadline: float) -> tuple[str | None, list[str]]:
    reader = PdfReader(BytesIO(data))
    # Many PDFs are encrypted only to restrict printing or copying and open with no password.
    if reader.is_encrypted:
        try:
            opened = reader.decrypt("")
        except Exception as exc:  # an unknown cipher cannot be opened either
            raise DocumentReadError("encrypted") from exc
        if not opened:
            raise DocumentReadError("encrypted")
    if len(reader.pages) > limits.MAX_PDF_PAGES:
        raise DocumentReadError("too_large")
    _check_time(deadline)
    try:
        metadata = reader.metadata
        raw_title = metadata.title if metadata is not None else None
    except Exception:  # damaged metadata must not stop the pages
        raw_title = None
    title = str(raw_title).strip() if raw_title else None

    pages: list[str] = []
    total = 0
    dropped = _DroppedText()

    def check() -> None:
        _check_time(deadline)
        if total > limits.MAX_CHARS or dropped.seen:
            raise DocumentReadError("too_large")

    def watch(*_: object) -> None:
        check()

    def count(text: str, *_: object) -> None:
        nonlocal total
        total += len(text)
        check()

    log = logging.getLogger("pypdf")
    log.addHandler(dropped)
    try:
        for page in reader.pages:
            _check_time(deadline)
            contents = page.get_contents()
            if contents is not None and len(contents.get_data()) > limits.MAX_PAGE_STREAM_BYTES:
                raise DocumentReadError("too_large")
            text = page.extract_text(visitor_operand_before=watch, visitor_text=count)
            pages.append(text.strip())
            # pypdf logs and drops errors raised while it reads a form inside a page: ask again.
            check()
    finally:
        log.removeHandler(dropped)
    return title, pages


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
            blocks = (
                _row_text(row, deadline) for row in _children(element) if row.tag == qn("w:tr")
            )
        elif element.tag == _PARAGRAPH:
            blocks = iter((_text(element, deadline),))
        else:
            continue
        for block in blocks:
            _check_time(deadline)
            total += len(block)
            if total > limits.MAX_CHARS:
                raise DocumentReadError("too_large")
            yield block


def _unpacked(data: bytes, deadline: float) -> BytesIO:
    """Copy a .docx into an uncompressed zip, refusing a hostile one before anything parses it.

    A zip's stated sizes can lie, and reading a whole entry then inflates far past them, so each
    entry is read only up to its stated size (a lie fails the checksum) and the library is given
    the copy.
    """
    out = BytesIO()
    markup = 0
    with zipfile.ZipFile(BytesIO(data)) as source:
        entries = source.infolist()
        unpacked = sum(e.file_size for e in entries)
        if len(entries) > limits.MAX_DOCX_ENTRIES or unpacked > limits.MAX_DOCX_BYTES:
            raise DocumentReadError("too_large")
        if len({e.filename for e in entries}) != len(entries):
            raise DocumentReadError("unreadable")
        parts: dict[str, bytes] = {}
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
            if markup > limits.MAX_DOCX_MARKUP:
                raise DocumentReadError("too_large")
            parts[entry.filename] = content
    # The library reads this list to choose what to parse, so it is checked before it is read.
    listed = parts.get(_CONTENT_TYPES, b"")
    _check_xml(listed)
    types = _ContentTypeMap.from_xml(listed)  # pyright: ignore[reportUnknownMemberType]
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as copy:
        for name, content in parts.items():
            _check_time(deadline)
            if not _is_kept_as_bytes(name, types):
                _check_xml(content)
            copy.writestr(name, content)
    out.seek(0)
    return out


def _is_kept_as_bytes(name: str, types: Any) -> bool:
    """Whether the library keeps this entry as bytes: its content type is a picture or a web page.

    The type is looked up as the library does it. The file's own name says nothing: a main part
    may be called anything. The lists of links are parsed by their place, whatever their type.
    """
    if name == _CONTENT_TYPES or name.endswith(".rels"):
        return False
    try:
        kind = types[PackURI(f"/{name}")] or ""  # a list may give an extension no type
    except KeyError:
        return False
    return kind.startswith(_BYTE_TYPES)


def _is_utf32(content: bytes) -> bool:
    """Whether a part starts like UTF-32: a byte-order mark, or "<" without one.

    Word writes none, and its characters can hold quote bytes that hide attributes.
    """
    starts = (codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE, b"\x00\x00\x00<\x00\x00\x00")
    return content.startswith(starts) or (
        content[:4] == b"<\x00\x00\x00" and content[5:8] == b"\x00\x00\x00"
    )


def _as_utf8(content: bytes) -> bytes | None:
    """Return an XML part as UTF-8, or None for a part no XML parser can read.

    Any other XML part is refused: it must be UTF-8 or UTF-16, with a byte-order mark and a
    declaration that agree. In another encoding a tag need not look like one to the byte checks.
    """
    if content.startswith(_EBCDIC_XML) or _is_utf32(content):
        raise DocumentReadError("unreadable")
    unmarked = content
    for mark in (codecs.BOM_UTF8, codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE):
        unmarked = unmarked.removeprefix(mark)
    # XML starts with "<", after white space at most. A picture or a font does not.
    if not unmarked.lstrip(b"\x00" + _SPACE).startswith(b"<"):
        return None
    names, must_declare = (b"utf-8",), False
    text = content.removeprefix(codecs.BOM_UTF8)
    for start, codec, order in _UTF16_STARTS:
        if content.startswith(start):
            marked = start in (codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)
            names, must_declare = (b"utf-16", b"utf-16" + order), not marked
            raw = content[len(start) :] if marked else content
            text = raw.decode(codec, "replace").encode("utf-8")
            if raw != text.decode("utf-8").encode(codec):  # it was not UTF-16 after all
                raise DocumentReadError("unreadable")
            break
    else:
        try:
            text.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise DocumentReadError("unreadable") from exc
    if b"\x00" in text:
        raise DocumentReadError("unreadable")
    declared = None
    if _DECLARES.match(text):
        declaration = _DECLARATION.match(text[:_MAX_DECLARATION])
        if declaration is None:
            raise DocumentReadError("unreadable")
        declared = declaration["encoding"]
    if (declared is None and must_declare) or (declared and declared.lower() not in names):
        raise DocumentReadError("unreadable")
    return text


def _check_xml(content: bytes) -> None:
    """Refuse an XML part with too much on one tag, or written so that this could not be seen.

    Parsing slows with the square of the number of attributes, not with the length of their
    values, so a tag is measured with its values left out. Word puts 100 KB and more in the one
    `o:gfxdata` value of a drawn shape.
    """
    text = _as_utf8(content)
    if text is None:
        return
    # A DTD can spell tags inside entity values, and Word files may not have one.
    if b"<!DOCTYPE" in text:
        raise DocumentReadError("unreadable")
    if len(text) <= limits.MAX_DOCX_TAG_BYTES:
        return
    # "<" cannot appear inside a tag, so each tag lies between one "<" and the next.
    for segment in text.split(b"<"):
        if len(segment) <= limits.MAX_DOCX_TAG_BYTES or segment.startswith((b"!", b"?")):
            continue
        tag = _TAG_BODY.match(segment)
        end = tag.end() if tag else 0
        # In a part that is broken XML, no ">" need follow.
        if end <= limits.MAX_DOCX_TAG_BYTES or segment[end : end + 1] != b">":
            continue
        if len(_QUOTED_VALUE.sub(b'""', segment[:end])) > limits.MAX_DOCX_TAG_BYTES:
            raise DocumentReadError("too_large")


def _children(element: Any) -> Iterator[Any]:
    """Yield child elements, looking through content controls and tracked insertions."""
    for child in element.iterchildren():
        if child.tag in _WRAPPERS:
            yield from _children(child)
        else:
            yield child


def _text(element: Any, deadline: float) -> str:
    """Text of a paragraph or table cell, visiting each node once.

    Links, tracked insertions, text boxes and equations are read. Deleted and moved-away text is
    not, nor is the second copy of a text box that older programs are given.
    """
    parts: list[str] = []
    new_paragraph = False
    stack: list[Any] = [element]
    visited = 0
    while stack:
        node = stack.pop()
        visited += 1
        if visited % 1_000 == 0:
            _check_time(deadline)
        tag = node.tag
        if tag in (_FALLBACK, _MOVED_AWAY):
            continue
        text = ""
        if tag == _PARAGRAPH:
            new_paragraph = bool(parts)
        elif tag in _TEXT_TAGS:
            text = node.text or ""
        elif tag in _MARK_TAGS and node.getparent().tag == _RUN:  # a tab stop is also "w:tab"
            text = _MARK_TAGS[tag]
        if text:
            if new_paragraph:
                parts.append(" ")
                new_paragraph = False
            parts.append(text)
        stack.extend(node.iterchildren(reversed=True))
    return "".join(parts)


def _row_text(row: Any, deadline: float) -> str:
    """One table row as `cell | cell`; a table inside a cell stays in that cell."""
    return " | ".join(_text(c, deadline) for c in _children(row) if c.tag == qn("w:tc"))


def main() -> None:
    """Read the request and the file from standard input and write the answer to standard output."""
    request = json.loads(sys.stdin.buffer.readline())
    for name in limits.LIMITS:
        setattr(limits, name, request["limits"][name])
    out = sys.stdout.buffer
    sys.stdout = sys.stderr  # nothing a library prints may get into the answer
    limit_process(limits.MAX_MEMORY, math.ceil(limits.MAX_SECONDS) + 1)
    try:
        pages, title = extract_document(sys.stdin.buffer.read(), request["suffix"])
        answer: dict[str, object] = {"pages": pages}
        if title:
            answer["title"] = title
    except DocumentReadError as exc:
        answer = {"reason": exc.reason, "cause": repr(exc.__cause__)[:500]}
    except MemoryError:  # raised while handling the file's own failure
        answer = {"reason": "too_large"}
    out.write(json.dumps(answer).encode())
    out.flush()


if __name__ == "__main__":
    main()
