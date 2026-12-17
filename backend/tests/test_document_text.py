import codecs
import json
import logging
import random
import subprocess
import sys
import zipfile
from io import BytesIO, TextIOWrapper
from pathlib import Path

import pytest
from docx import Document
from pypdf import PageObject, PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
)

from studiolo.cli import bundle_checks
from studiolo.storage import document_extract, document_text
from studiolo.storage.document_text import LIMITS, DocumentReadError, read_pages

TWELVE = (Path(__file__).parent / "fixtures" / "twelve-pages.pdf").read_bytes()


def saved(document) -> bytes:
    out = BytesIO()
    document.save(out)
    return out.getvalue()


def word(*paragraphs: str) -> bytes:
    document = Document()
    for text in paragraphs:
        document.add_paragraph(text)
    return saved(document)


def encrypted_pdf(user: str, owner: str, algorithm: str) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(TWELVE)))
    writer.encrypt(user_password=user, owner_password=owner, algorithm=algorithm)
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


def rezip(data: bytes, extra: dict[str, bytes], method: int = zipfile.ZIP_DEFLATED) -> bytes:
    out = BytesIO()
    with zipfile.ZipFile(BytesIO(data)) as source, zipfile.ZipFile(out, "w", method) as target:
        for name in source.namelist():
            target.writestr(name, source.read(name))
        for name, content in extra.items():
            target.writestr(name, content)
    return out.getvalue()


def pages_of(data: bytes, filename: str) -> list[str]:
    """Read in this process, which is what the child does; much faster than starting one."""
    return document_extract.extract_pages(data, Path(filename).suffix.lower())


def reason(data: bytes, filename: str, read=pages_of) -> str:
    with pytest.raises(DocumentReadError) as caught:
        read(data, filename)
    assert caught.value.code == "invalid_input"
    assert caught.value.message
    return caught.value.reason


def test_a_twelve_page_pdf_gives_its_twelve_pages_in_order():
    assert pages_of(TWELVE, "Lecture.PDF") == [f"This is page {n} of 12." for n in range(1, 13)]


def test_word_paragraphs_and_tables_keep_their_order():
    document = Document()
    document.add_paragraph("Before the table")
    table = document.add_table(rows=2, cols=2)
    for row, values in zip(table.rows, (("Term", "Meaning"), ("WAL", "log first")), strict=True):
        for cell, value in zip(row.cells, values, strict=True):
            cell.text = value
    document.add_paragraph("Sau bảng")
    assert pages_of(saved(document), "notes.docx") == [
        "Before the table\nTerm | Meaning\nWAL | log first\nSau bảng"
    ]


def test_a_nested_table_stays_in_its_cell():
    document = Document()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "outer"
    cell.add_table(rows=1, cols=1).cell(0, 0).text = "inner"
    assert pages_of(saved(document), "notes.docx") == ["outer inner"]


def test_tracked_insertions_are_read_and_content_controls_looked_into():
    body = (
        "<w:sdt><w:sdtContent><w:p><w:r><w:t>in a control</w:t></w:r></w:p></w:sdtContent></w:sdt>"
        "<w:p><w:ins><w:r><w:t>added</w:t></w:r></w:ins>"
        "<w:del><w:r><w:delText>removed</w:delText></w:r></w:del></w:p>"
    )
    data = word()
    with zipfile.ZipFile(BytesIO(data)) as source:
        xml = source.read("word/document.xml").replace(b"<w:body>", b"<w:body>" + body.encode())
        parts = {n: source.read(n) for n in source.namelist()} | {"word/document.xml": xml}
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as target:
        for name, content in parts.items():
            target.writestr(name, content)
    assert pages_of(out.getvalue(), "a.docx") == ["in a control\nadded"]


def test_long_word_text_is_cut_into_pages_at_paragraph_ends():
    paragraphs = [f"{n} " + "x" * 1_000 for n in range(5)]
    pages = pages_of(word(*paragraphs), "long.docx")
    assert [page.split(" ", 1)[0] for page in pages] == ["0", "2", "4"]
    assert "\n".join(pages) == "\n".join(paragraphs)


@pytest.mark.parametrize("name", ["a.txt", "a.md", "a.markdown"])
def test_text_is_read_as_utf8(name):
    assert pages_of("# Tiêu đề\n\nNội dung".encode("utf-8-sig"), name) == ["# Tiêu đề\n\nNội dung"]


def test_text_in_other_encodings_is_read():
    assert pages_of(codecs.BOM_UTF16_LE + "chào".encode("utf-16-le"), "a.txt") == ["chào"]
    assert pages_of("café".encode("cp1252"), "a.csv") == ["café"]


def test_a_line_longer_than_a_page_is_cut():
    pages = pages_of(b"y" * 7_000, "a.txt")
    assert [len(page) for page in pages] == [3_000, 3_000, 1_000]


def test_every_csv_page_starts_with_the_header():
    rows = [f"{n},{'v' * 100}" for n in range(100)]
    pages = pages_of("\n".join(["id,value", *rows]).encode(), "data.csv")
    assert len(pages) > 1
    assert all(page.startswith("id,value\n") for page in pages)
    assert [line for page in pages for line in page.split("\n")[1:]] == rows


def test_a_huge_csv_header_is_not_copied_onto_every_page():
    pages = pages_of(("h" * 2_000 + "\n" + "row\n" * 3_000).encode(), "data.csv")
    assert sum(page.count("h") for page in pages) == 2_000


def test_empty_files():
    assert pages_of(b"", "a.txt") == []
    assert pages_of(b"only,a,header", "a.csv") == ["only,a,header"]


@pytest.mark.parametrize(
    ("data", "name"),
    [
        (b"not a pdf at all", "a.pdf"),
        (TWELVE[:200], "a.pdf"),
        (b"PK\x03\x04 cut off", "a.docx"),
        (b"abc\x00def", "a.txt"),
    ],
)
def test_broken_files_are_refused(data, name):
    assert reason(data, name) == "unreadable"


def test_other_types_are_refused():
    assert reason(b"x", "photo.png", read_pages) == "unsupported"
    assert reason(b"x", "no-ending", read_pages) == "unsupported"


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-256"])
def test_a_password_protected_pdf_is_refused(algorithm):
    assert reason(encrypted_pdf("secret", "owner", algorithm), "a.pdf") == "encrypted"


def test_a_pdf_restricted_only_against_changes_is_read():
    assert len(pages_of(encrypted_pdf("", "owner", "AES-256"), "a.pdf")) == 12


def test_a_password_protected_word_file_is_refused():
    assert reason(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + bytes(100), "a.docx") == "encrypted"


@pytest.mark.parametrize(
    ("limit", "value", "data", "name"),
    [
        ("MAX_PDF_PAGES", 11, TWELVE, "a.pdf"),
        ("MAX_PAGE_STREAM_BYTES", 10, TWELVE, "a.pdf"),
        ("MAX_CHARS", 100, TWELVE, "a.pdf"),
        ("MAX_CHARS", 100, word("z" * 101), "a.docx"),
        ("MAX_DOCX_ENTRIES", 3, word("a"), "a.docx"),
        ("MAX_DOCX_MARKUP", 10, word("a"), "a.docx"),
    ],
)
def test_each_limit_is_enforced(monkeypatch, limit, value, data, name):
    monkeypatch.setattr(document_text, limit, value)
    assert reason(data, name) == "too_large"


@pytest.mark.parametrize(("data", "name"), [(TWELVE, "a.pdf"), (word("a"), "a.docx")])
def test_reading_stops_when_its_time_is_up(monkeypatch, data, name):
    monkeypatch.setattr(document_text, "MAX_SECONDS", -1.0)
    assert reason(data, name) == "too_slow"


def form_pdf(text: str) -> bytes:
    """A one-page PDF whose only text sits in a form, which pypdf reads in a nested pass."""
    writer = PdfWriter()
    page = writer.add_blank_page(200, 200)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    fonts = DictionaryObject({NameObject("/F1"): writer._add_object(font)})
    form = DecodedStreamObject()
    form.set_data(f"BT /F1 12 Tf 10 100 Td ({text}) Tj ET".encode())
    form[NameObject("/Type")] = NameObject("/XObject")
    form[NameObject("/Subtype")] = NameObject("/Form")
    form[NameObject("/BBox")] = ArrayObject([NumberObject(v) for v in (0, 0, 200, 200)])
    form[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): fonts})
    content = DecodedStreamObject()
    content.set_data(b"/X Do")
    page[NameObject("/Contents")] = writer._add_object(content)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/XObject"): DictionaryObject({NameObject("/X"): writer._add_object(form)})}
    )
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


def test_a_limit_hit_inside_a_form_still_refuses_the_file(monkeypatch):
    data = form_pdf("z" * 200)
    assert pages_of(data, "a.pdf") == ["z" * 200]
    monkeypatch.setattr(document_text, "MAX_CHARS", 100)
    assert reason(data, "a.pdf") == "too_large"


def test_the_pdf_library_limit_is_reported_as_too_large():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(TWELVE)))
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 12 Tf 1 1 Td (a) Tj ET\n" * 330_000)  # more than pypdf will take
    writer.pages[0][NameObject("/Contents")] = writer._add_object(content.flate_encode())
    out = BytesIO()
    writer.write(out)
    assert reason(out.getvalue(), "a.pdf") == "too_large"


def test_a_file_over_the_size_limit_is_not_even_started(monkeypatch):
    monkeypatch.setattr(document_text, "MAX_BYTES", 10)
    assert reason(b"x" * 11, "a.txt", read_pages) == "too_large"


@pytest.mark.parametrize(
    ("data", "name", "expected"),
    [
        (TWELVE, "a.pdf", [f"This is page {n} of 12." for n in range(1, 13)]),
        (word("Đường dây"), "a.docx", ["Đường dây"]),
        ("Tiếng Việt".encode(), "a.txt", ["Tiếng Việt"]),
    ],
)
def test_the_child_process_returns_the_pages(data, name, expected):
    assert read_pages(data, name) == expected


@pytest.mark.parametrize(
    ("data", "name", "why"),
    [
        (b"not a pdf at all", "a.pdf", "unreadable"),
        (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + bytes(100), "a.docx", "encrypted"),
    ],
)
def test_the_child_process_says_why_it_refused(data, name, why):
    assert reason(data, name, read_pages) == why


def test_the_child_process_is_killed_when_its_time_is_up(monkeypatch):
    monkeypatch.setattr(document_text, "MAX_SECONDS", 0.05)
    assert reason(TWELVE, "a.pdf", read_pages) == "too_slow"


@pytest.mark.skipif(sys.platform == "darwin", reason="macOS may refuse a memory cap")
def test_the_child_process_cannot_use_more_than_its_memory(monkeypatch):
    lines = b"ab\n" * 6_900_000  # hundreds of megabytes once it is a list of lines
    monkeypatch.setattr(document_text, "MAX_MEMORY", 300 * 1024 * 1024)
    assert reason(lines, "a.txt", read_pages) == "too_large"


def test_a_child_that_dies_without_answering_is_an_unreadable_file(monkeypatch):
    monkeypatch.setattr(document_text, "_CHILD_MODULE", "studiolo.storage.no_such_module")
    assert reason(b"x", "a.txt", read_pages) == "unreadable"


def test_the_child_answers_one_request_on_its_pipes(monkeypatch):
    request = {"suffix": ".txt", "limits": {n: getattr(document_text, n) for n in LIMITS}}
    stdin = TextIOWrapper(BytesIO(json.dumps(request).encode() + b"\nhello"))
    stdout = TextIOWrapper(BytesIO())
    monkeypatch.setattr(sys, "stdin", stdin)
    monkeypatch.setattr(sys, "stdout", stdout)
    monkeypatch.setattr(document_extract, "limit_process", lambda *_: None)
    document_extract.main()
    assert json.loads(stdout.buffer.getvalue()) == {"pages": ["hello"]}


def test_the_frozen_app_starts_itself_as_the_child(monkeypatch):
    started = []

    def run(command, **_):
        started.extend(command[1:])
        return subprocess.CompletedProcess(command, 0, b'{"pages": ["ok"]}')

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(subprocess, "run", run)
    assert read_pages(b"x", "a.txt") == ["ok"]
    assert started == [document_text.CHILD_FLAG]


def docx_with(body: str, **parts: bytes) -> bytes:
    """A Word file with `body` at the start of its document body, plus extra parts."""
    with zipfile.ZipFile(BytesIO(word())) as source:
        xml = source.read("word/document.xml").replace(b"<w:body>", b"<w:body>" + body.encode())
        content = {n: source.read(n) for n in source.namelist()} | {"word/document.xml": xml}
    out = BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for name, value in (content | parts).items():
            target.writestr(name, value)
    return out.getvalue()


def run(text: str) -> str:
    return f"<w:r><w:t>{text}</w:t></w:r>"


def test_paragraphs_nested_in_a_table_cell_are_read_once_each():
    nested = "<w:p>" + run("a") + "<w:p>" + run("b") + "<w:p>" + run("c") + "</w:p></w:p></w:p>"
    body = f"<w:tbl><w:tr><w:tc>{nested}</w:tc></w:tr></w:tbl>"
    assert pages_of(docx_with(body), "a.docx") == ["a b c"]


@pytest.mark.parametrize("in_table", [False, True])
def test_a_text_box_is_read_once(in_table):
    box = f"<w:r><w:pict><w:txbxContent><w:p>{run('boxed')}</w:p></w:txbxContent></w:pict></w:r>"
    body = "<w:p>" + run("outer") + box + "</w:p>"
    if in_table:
        body = f"<w:tbl><w:tr><w:tc>{body}</w:tc></w:tr></w:tbl>"
    assert pages_of(docx_with(body), "a.docx") == ["outer boxed"]


def test_time_is_checked_inside_one_long_paragraph(monkeypatch):
    checks = []
    monkeypatch.setattr(document_extract, "_check_time", checks.append)
    pages_of(docx_with("<w:p>" + "<w:r/>" * 5_000 + "</w:p>"), "a.docx")
    assert len(checks) >= 5


def test_equations_tabs_and_breaks_are_kept():
    math = "http://schemas.openxmlformats.org/officeDocument/2006/math"
    equation = f'<m:oMath xmlns:m="{math}"><m:r><m:t>E=mc2</m:t></m:r></m:oMath>'
    body = (
        "<w:p><w:pPr><w:tabs><w:tab w:val='left' w:pos='1'/></w:tabs></w:pPr>"
        f"{run('Energy:')}<w:r><w:tab/></w:r>{equation}<w:r><w:br/><w:t>done</w:t></w:r></w:p>"
    )
    assert pages_of(docx_with(body), "a.docx") == ["Energy:\tE=mc2\ndone"]


def test_a_tag_over_the_limit_is_refused_before_parsing(monkeypatch):
    monkeypatch.setattr(document_text, "MAX_DOCX_TAG_BYTES", 2_000)
    attributes = " ".join(f'a{n}="x>y"' for n in range(400))
    assert reason(docx_with(f"<w:p {attributes}/>"), "a.docx") == "too_large"
    long_text = docx_with("<w:p>" + run("it's " * 1_000) + "</w:p>")
    assert pages_of(long_text, "a.docx")


@pytest.mark.parametrize("encoding", ["cp037", "utf-7"])
def test_an_encoding_that_would_hide_tags_is_refused(encoding):
    xml = f'<?xml version="1.0" encoding="{encoding}"?><a/>'.encode(encoding)
    assert reason(docx_with("", **{"word/extra.xml": xml}), "a.docx") == "unreadable"


def test_a_few_bad_bytes_leave_a_utf8_file_readable():
    text = "Tiếng Việt có dấu rất quan trọng"
    assert pages_of(text.encode() + b"\xff", "a.txt") == [text + "�"]


def test_quoted_csv_records_are_not_split():
    note = "\n".join(f"line {n}" for n in range(100))
    header = 'id,"long\nname"'
    records = [f'{n},"{note}"' for n in range(8)]
    pages = pages_of("\r\n".join([header, *records]).encode(), "a.csv")
    assert len(pages) > 1
    assert all(page.startswith(header + "\n") and page.endswith('line 99"') for page in pages)
    assert "\n".join(page[len(header) + 1 :] for page in pages) == "\n".join(records)


@pytest.mark.parametrize(
    "message",
    [
        "Impossible to decode XFormObject /X: Reached maximum number of tokens per stream.",
        "Exceeded 5000 form XObject invocations while extracting text; skipped.",
        "Impossible to decode XFormObject /X: ",
    ],
)
def test_text_pypdf_drops_for_a_limit_refuses_the_file(monkeypatch, message):
    extract = PageObject.extract_text

    def warn_and_extract(page, **visitors):
        logging.getLogger("pypdf._page").warning(message)
        return extract(page, **visitors)

    monkeypatch.setattr(PageObject, "extract_text", warn_and_extract)
    assert reason(TWELVE, "a.pdf") == "too_large"


@pytest.mark.parametrize("then", ["carries on", "raises something else"])
def test_memory_running_out_inside_pypdf_refuses_the_file(monkeypatch, then):
    extract = PageObject.extract_text

    def run_out_and_hide_it(page, **visitors):
        try:
            raise MemoryError
        except MemoryError:
            if then != "carries on":
                raise ValueError("error reading the file") from None
        return extract(page, **visitors)

    monkeypatch.setattr(PageObject, "extract_text", run_out_and_hide_it)
    assert reason(TWELVE, "a.pdf") == "too_large"


def test_a_zip_bomb_is_refused_before_it_is_unpacked():
    bomb = rezip(word("a"), {"word/media/big.bin": bytes(document_text.MAX_DOCX_BYTES + 1)})
    assert len(bomb) < 200_000
    assert reason(bomb, "a.docx") == "too_large"


def test_a_part_that_lies_about_its_size_is_refused():
    data = bytearray(rezip(word("a"), {"word/media/big.bin": bytes(100_000)}))
    true_size = (100_000).to_bytes(4, "little")
    assert data.count(true_size) == 2  # the local header and the directory
    assert reason(bytes(data).replace(true_size, (10).to_bytes(4, "little")), "a.docx") == (
        "unreadable"
    )


def test_unusual_zip_compression_is_refused():
    assert reason(rezip(word("a"), {}, zipfile.ZIP_BZIP2), "a.docx") == "unreadable"


def test_doctor_reads_a_sample_of_each(monkeypatch):
    assert bundle_checks._file_reader().level == "ok"
    monkeypatch.setattr(bundle_checks, "read_pages", lambda *_: [])
    assert bundle_checks._file_reader().level == "fail"


def test_a_drawn_shape_with_a_large_data_attribute_is_read():
    # Word writes the whole shape as one attribute of 100 KB and more.
    data = "UEsDBBQABgAIAAAAIQC2&#xA;" * 4_500
    shape = (
        '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" '
        f'xmlns:o="urn:schemas-microsoft-com:office:office" o:gfxdata="{data}"/></w:pict></w:r>'
        f"{run('beside the drawing')}</w:p>"
    )
    assert len(data) > document_text.MAX_DOCX_TAG_BYTES
    assert "beside the drawing" in pages_of(docx_with(shape), "a.docx")[0]


def test_quote_bytes_in_a_utf16_name_do_not_hide_attributes(monkeypatch):
    monkeypatch.setattr(document_text, "MAX_DOCX_TAG_BYTES", 2_000)
    # U+0122 holds the byte of a double quote in UTF-16.
    attributes = " ".join(f'aĢ{n}=""' for n in range(400))
    part = f'<?xml version="1.0" encoding="UTF-16"?><a {attributes}/>'.encode("utf-16")
    assert reason(docx_with("", **{"word/extra.xml": part}), "a.docx") == "too_large"


def test_a_picture_inside_a_word_file_is_not_mistaken_for_markup():
    picture = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + random.Random(1).randbytes(3_000_000)
    data = docx_with(f"<w:p>{run('with a photo')}</w:p>", **{"word/media/image1.png": picture})
    assert "with a photo" in pages_of(data, "a.docx")[0]


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16-be"])
def test_a_utf16_part_without_a_byte_order_mark_is_still_checked(monkeypatch, encoding):
    monkeypatch.setattr(document_text, "MAX_DOCX_TAG_BYTES", 2_000)
    attributes = " ".join(f'a{n}="x"' for n in range(400))
    part = f'<?xml version="1.0" encoding="UTF-16"?><a {attributes}/>'.encode(encoding)
    assert reason(docx_with("", **{"word/extra.xml": part}), "a.docx") == "too_large"


@pytest.mark.parametrize(
    ("mark", "encoding"),
    [
        (codecs.BOM_UTF32_LE, "utf-32-le"),
        (codecs.BOM_UTF32_BE, "utf-32-be"),
        (b"", "utf-32-le"),
        (b"", "utf-32-be"),
    ],
)
def test_a_utf32_part_is_refused_before_it_is_parsed(mark, encoding):
    # U+2200 and U+2700 hold quote bytes, which would pass attribute names off as values.
    attributes = " ".join(f'a\u2200{n}="\u2700"' for n in range(50))
    part = mark + f"<a {attributes}/>".encode(encoding)
    assert reason(docx_with("", **{"word/document.xml": part}), "a.docx") == "unreadable"


UTF7_DECLARATION = b'<?xml version="1.0"' + b" " * 500 + b'encoding="UTF-7"?>'


@pytest.mark.parametrize(
    "part",
    [
        # Padding pushes the encoding out of reach, and UTF-7 spells "<" as "+ADw-".
        UTF7_DECLARATION + b"+ADw-a x=+ACI-1+ACI-/+AD4-",
        b'<?xml version="1.0"' + b" " * 500 + b"?><a/>",
        b'<?xml version="1.0" x="?>" encoding="UTF-7"?><a/>',
        b'<?xml version="1.0" encoding="us-ascii"?><a/>',
        codecs.BOM_UTF8 + b'<?xml version="1.0" encoding="UTF-16"?><a/>',
        '<?xml version="1.0" encoding="UTF-8"?><a/>'.encode("utf-16"),
        codecs.BOM_UTF16_LE + '<?xml version="1.0" encoding="UTF-16BE"?><a/>'.encode("utf-16-le"),
        "<a/>".encode("utf-16-le"),
    ],
    ids=[
        "padded utf-7",
        "declaration too long",
        "quoted end mark",
        "ascii",
        "utf-8 mark, utf-16 name",
        "utf-16 mark, utf-8 name",
        "byte orders differ",
        "utf-16 with no mark or name",
    ],
)
def test_a_part_whose_encoding_is_not_certain_is_refused(part):
    assert reason(docx_with("", **{"word/extra.xml": part}), "a.docx") == "unreadable"


def test_a_part_with_a_document_type_is_refused():
    # An entity value can hold a whole tag, spelled so that no byte check sees it.
    part = b"<!DOCTYPE a [<!ENTITY e \"&#60;b x='1'/>\">]><a>&e;</a>"
    assert reason(docx_with("", **{"word/extra.xml": part}), "a.docx") == "unreadable"


@pytest.mark.parametrize(
    "part",
    [
        b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<a/>',
        codecs.BOM_UTF8 + b"<?xml version='1.0' encoding = 'utf-8' ?><a/>",
        '<?xml version="1.0" encoding="UTF-16"?><a>chào</a>'.encode("utf-16"),
        b"\r\n <a/>",
    ],
    ids=["as Word writes it", "mark and single quotes", "utf-16", "leading white space"],
)
def test_a_utf8_or_utf16_part_is_accepted(part):
    data = docx_with(f"<w:p>{run('still read')}</w:p>", **{"word/extra.xml": part})
    assert "still read" in pages_of(data, "a.docx")[0]


SVG_DOCTYPE = (
    b'<?xml version="1.0" encoding="UTF-8"?>\n'
    b'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" '
    b'"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n'
    b'<svg xmlns="http://www.w3.org/2000/svg"/>'
)
DOCTYPE_PART = b'<!DOCTYPE a [<!ENTITY e "x">]>'


def typed(data: bytes, entry: str) -> bytes:
    """`data` with one more `entry` in its list of content types."""
    with zipfile.ZipFile(BytesIO(data)) as source:
        parts = {n: source.read(n) for n in source.namelist()}
    types = parts["[Content_Types].xml"]
    parts["[Content_Types].xml"] = types.replace(b"</Types>", entry.encode() + b"</Types>")
    out = BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for name, content in parts.items():
            target.writestr(name, content)
    return out.getvalue()


def test_a_picture_with_a_document_type_does_not_stop_the_reading():
    # LibreOffice stores an SVG as it is, and these often name a document type.
    data = docx_with(f"<w:p>{run('beside the drawing')}</w:p>", **{"word/media/a.svg": SVG_DOCTYPE})
    data = typed(data, '<Default Extension="SVG" ContentType="image/svg+xml"/>')
    assert "beside the drawing" in pages_of(data, "a.docx")[0]


def test_a_main_part_named_like_a_picture_is_still_checked():
    main = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
    with zipfile.ZipFile(BytesIO(word("a"))) as source:
        parts = {n: source.read(n) for n in source.namelist()}
    xml = parts.pop("word/document.xml")
    parts["word/document.svg"] = xml.replace(b"?>", b"?>" + DOCTYPE_PART.replace(b"a", b"w"), 1)
    for name in ("[Content_Types].xml", "_rels/.rels"):
        parts[name] = parts[name].replace(b"word/document.xml", b"word/document.svg")
    assert main.encode() in parts["[Content_Types].xml"]
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as target:
        for name, content in parts.items():
            target.writestr(name, content)
    assert reason(out.getvalue(), "a.docx") == "unreadable"


@pytest.mark.parametrize("name", ["_rels/.rels", "word/_rels/document.xml.rels"])
def test_a_list_of_links_typed_as_a_picture_is_still_checked(name):
    # These are parsed by their place in the file, whatever type they are given.
    with zipfile.ZipFile(BytesIO(word("a"))) as source:
        links = source.read(name).replace(b"?>", b"?>" + DOCTYPE_PART, 1)
    data = typed(
        docx_with("", **{name: links}), f'<Override PartName="/{name}" ContentType="image/png"/>'
    )
    assert reason(data, "a.docx") == "unreadable"


def test_the_list_of_content_types_is_always_checked():
    data = typed(word("a"), '<Override PartName="/[Content_Types].xml" ContentType="image/png"/>')
    with zipfile.ZipFile(BytesIO(data)) as source:
        types = source.read("[Content_Types].xml").replace(b"?>", b"?>" + DOCTYPE_PART, 1)
    assert reason(rezip_over(data, "[Content_Types].xml", types), "a.docx") == "unreadable"


def rezip_over(data: bytes, name: str, content: bytes) -> bytes:
    """`data` with one entry replaced."""
    out = BytesIO()
    with zipfile.ZipFile(BytesIO(data)) as source, zipfile.ZipFile(out, "w") as target:
        for n in source.namelist():
            target.writestr(n, content if n == name else source.read(n))
    return out.getvalue()


@pytest.mark.parametrize("content_type", ["text/html", "application/xhtml+xml"])
def test_an_embedded_web_page_with_a_document_type_does_not_stop_the_reading(content_type):
    page = b"<!DOCTYPE html>\n<html><body>chunk</body></html>"
    data = docx_with(f"<w:p>{run('beside the chunk')}</w:p>", **{"word/chunk.html": page})
    data = typed(data, f'<Default Extension="html" ContentType="{content_type}"/>')
    assert "beside the chunk" in pages_of(data, "a.docx")[0]


def test_a_content_type_left_empty_does_not_stop_the_reading():
    data = docx_with(f"<w:p>{run('still read')}</w:p>", **{"word/x.bin": b"\x00\x01"})
    data = typed(data, '<Default Extension="bin"/>')
    assert "still read" in pages_of(data, "a.docx")[0]
