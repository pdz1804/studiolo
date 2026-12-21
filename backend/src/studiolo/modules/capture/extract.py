"""Readable-text extraction from a fetched page (trafilatura)."""

from dataclasses import dataclass
from html import unescape
from typing import Any
from urllib.parse import urljoin, urlsplit

import trafilatura
from trafilatura.utils import decode_file

from studiolo.contracts.errors import ErrorCode
from studiolo.modules.capture.failures import CaptureFailureError
from studiolo.modules.capture.fetch import FetchedPage

MIN_CHARS = 40  # below this a page is a stub (login wall, empty shell), not an article
WEB_SCHEMES = frozenset({"http", "https"})


@dataclass(frozen=True)
class Extracted:
    """The readable part of a page."""

    title: str | None
    attribution: str | None
    text: str


def _sanitize_links(tree: Any, base_url: str) -> None:
    """Absolute web links only; icon-only anchors are removed so headings survive."""
    for anchor in tree.xpath("//a"):
        if not anchor.text_content().strip() and not anchor.xpath(".//img"):
            anchor.drop_tree()
            continue
        href = anchor.get("href")
        if href is None:
            anchor.drop_tag()
            continue
        try:
            absolute = urljoin(base_url, unescape(href).strip())
            parts = urlsplit(absolute)
            hostname = parts.hostname
        except ValueError:
            anchor.drop_tag()
            continue
        if parts.scheme.lower() in WEB_SCHEMES and hostname:
            anchor.set("href", absolute)
        else:
            anchor.drop_tag()


def extract_readable(page: FetchedPage) -> Extracted:
    """Turn fetched bytes into Markdown-ish text plus title and attribution.

    Raises CAPTURE_REJECTED when nothing readable is found, so an empty page never reaches an agent.
    """
    if page.content_type == "text/plain":
        text = page.body.decode("utf-8", errors="replace").strip()
        title, attribution = None, None
    else:
        html = decode_file(page.body)
        tree: Any = trafilatura.load_html(html)
        if tree is not None:
            _sanitize_links(tree, page.final_url)
        text = (
            trafilatura.extract(
                tree if tree is not None else html, url=page.final_url,
                output_format="markdown", include_comments=False, include_tables=True,
                favor_precision=True, include_links=True,
            )
            or ""
        ).strip()  # fmt: skip
        meta = trafilatura.extract_metadata(html, default_url=page.final_url)
        title = meta.title
        parts = [p for p in (meta.author, meta.sitename) if p]
        attribution = ", ".join(parts) or None
    if len(text) < MIN_CHARS:
        raise CaptureFailureError(
            ErrorCode.CAPTURE_REJECTED,
            "no readable content was found on that page",
            "no_readable_text",
        )
    return Extracted(title=title, attribution=attribution, text=text)
