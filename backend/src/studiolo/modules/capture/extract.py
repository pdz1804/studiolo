"""Readable-text extraction from a fetched page (trafilatura)."""

import re
from dataclasses import dataclass
from html import escape, unescape
from urllib.parse import urljoin, urlsplit

import trafilatura
from trafilatura.utils import decode_file

from studiolo.contracts.errors import ErrorCode
from studiolo.modules.capture.failures import CaptureFailureError
from studiolo.modules.capture.fetch import FetchedPage

MIN_CHARS = 40  # below this a page is a stub (login wall, empty shell), not an article
WEB_SCHEMES = frozenset({"http", "https"})
_ANCHOR = re.compile(
    r"<a\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>(?:(?!</?a\b).)*?</a>", re.IGNORECASE | re.DOTALL
)
_HREF = re.compile(r"""\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""", re.IGNORECASE)
_TAG = re.compile(r"<[^>]+>")
_IMAGE = re.compile(r"<img\b", re.IGNORECASE)


@dataclass(frozen=True)
class Extracted:
    """The readable part of a page."""

    title: str | None
    attribution: str | None
    text: str


def _sanitize_links(html: str, base_url: str) -> str:
    """Absolute web links only; icon-only anchors are removed so headings survive."""

    def replace(match: re.Match[str]) -> str:
        block = match.group(0)
        opening_end = block.find(">") + 1
        opening, inner = block[:opening_end], block[opening_end:-4]
        text = _TAG.sub("", inner).strip()
        if not text and not _IMAGE.search(inner):
            return ""
        href = _HREF.search(opening)
        if href is None:
            return inner
        raw = next(group for group in href.groups() if group is not None)
        absolute = urljoin(base_url, unescape(raw).strip())
        parts = urlsplit(absolute)
        if parts.scheme.lower() in WEB_SCHEMES and parts.hostname:
            link = f' href="{escape(absolute, quote=True)}"'
            return opening[: href.start()] + link + opening[href.end() :] + inner + "</a>"
        return inner

    return _ANCHOR.sub(replace, html)


def extract_readable(page: FetchedPage) -> Extracted:
    """Turn fetched bytes into Markdown-ish text plus title and attribution.

    Raises CAPTURE_REJECTED when nothing readable is found, so an empty page never reaches an agent.
    """
    if page.content_type == "text/plain":
        text = page.body.decode("utf-8", errors="replace").strip()
        title, attribution = None, None
    else:
        html = decode_file(page.body)
        text = (
            trafilatura.extract(
                _sanitize_links(html, page.final_url), url=page.final_url,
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
