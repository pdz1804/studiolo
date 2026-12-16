import codecs
import zipfile
from io import BytesIO
from pathlib import Path

import pytest
from docx import Document
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
)

from studiolo.cli import bundle_checks
from studiolo.storage import document_text
from studiolo.storage.document_text import DocumentReadError, read_pages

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


def reason(data: bytes, filename: str) -> str:
    with pytest.raises(DocumentReadError) as caught:
        read_pages(data, filename)
    assert caught.value.code == "invalid_input"
    assert caught.value.message
    return caught.value.reason


def test_a_twelve_page_pdf_gives_its_twelve_pages_in_order():
    assert read_pages(TWELVE, "Lecture.PDF") == [f"This is page {n} of 12." for n in range(1, 13)]


def test_word_paragraphs_and_tables_keep_their_order():
    document = Document()
    document.add_paragraph("Before the table")
    table = document.add_table(rows=2, cols=2)
    for row, values in zip(table.rows, (("Term", "Meaning"), ("WAL", "log first")), strict=True):
        for cell, value in zip(row.cells, values, strict=True):
            cell.text = value
    document.add_paragraph("Sau bảng")
    assert read_pages(saved(document), "notes.docx") == [
        "Before the table\nTerm | Meaning\nWAL | log first\nSau bảng"
    ]


def test_a_nested_table_stays_in_its_cell():
    document = Document()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "outer"
    cell.add_table(rows=1, cols=1).cell(0, 0).text = "inner"
    assert read_pages(saved(document), "notes.docx") == ["outer inner"]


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
    assert read_pages(out.getvalue(), "a.docx") == ["in a control\nadded"]


def test_long_word_text_is_cut_into_pages_at_paragraph_ends():
    paragraphs = [f"{n} " + "x" * 1_000 for n in range(5)]
    pages = read_pages(word(*paragraphs), "long.docx")
    assert [page.split(" ", 1)[0] for page in pages] == ["0", "2", "4"]
    assert "\n".join(pages) == "\n".join(paragraphs)


@pytest.mark.parametrize("name", ["a.txt", "a.md", "a.markdown"])
def test_text_is_read_as_utf8(name):
    assert read_pages("# Tiêu đề\n\nNội dung".encode("utf-8-sig"), name) == [
        "# Tiêu đề\n\nNội dung"
    ]


def test_text_in_other_encodings_is_read():
    assert read_pages(codecs.BOM_UTF16_LE + "chào".encode("utf-16-le"), "a.txt") == ["chào"]
    assert read_pages("café".encode("cp1252"), "a.csv") == ["café"]


def test_a_line_longer_than_a_page_is_cut():
    pages = read_pages(b"y" * 7_000, "a.txt")
    assert [len(page) for page in pages] == [3_000, 3_000, 1_000]


def test_every_csv_page_starts_with_the_header():
    rows = [f"{n},{'v' * 100}" for n in range(100)]
    pages = read_pages("\n".join(["id,value", *rows]).encode(), "data.csv")
    assert len(pages) > 1
    assert all(page.startswith("id,value\n") for page in pages)
    assert [line for page in pages for line in page.split("\n")[1:]] == rows


def test_a_huge_csv_header_is_not_copied_onto_every_page():
    pages = read_pages(("h" * 2_000 + "\n" + "row\n" * 3_000).encode(), "data.csv")
    assert sum(page.count("h") for page in pages) == 2_000


def test_empty_files():
    assert read_pages(b"", "a.txt") == []
    assert read_pages(b"only,a,header", "a.csv") == ["only,a,header"]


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
    assert reason(b"x", "photo.png") == "unsupported"
    assert reason(b"x", "no-ending") == "unsupported"


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-256"])
def test_a_password_protected_pdf_is_refused(algorithm):
    assert reason(encrypted_pdf("secret", "owner", algorithm), "a.pdf") == "encrypted"


def test_a_pdf_restricted_only_against_changes_is_read():
    assert len(read_pages(encrypted_pdf("", "owner", "AES-256"), "a.pdf")) == 12


def test_a_password_protected_word_file_is_refused():
    assert reason(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + bytes(100), "a.docx") == "encrypted"


@pytest.mark.parametrize(
    ("limit", "value", "data", "name"),
    [
        ("MAX_BYTES", 10, b"x" * 11, "a.txt"),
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
    assert read_pages(data, "a.pdf") == ["z" * 200]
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
