"""Captured pages keep absolute web links and GitHub README headings."""

import re
from pathlib import Path

import trafilatura

from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import FetchedPage

FIXTURES = Path(__file__).parent / "fixtures" / "github"
GITHUB_PAGES = {
    "pydantic-ai.html": "https://github.com/pydantic/pydantic-ai",
    "trafilatura.html": "https://github.com/adbar/trafilatura",
    "studiolo.html": "https://github.com/pdz1804/studiolo",
}

LINKS_HTML = """<!doctype html><html><head><title>Links</title></head><body>
<article><h1>A page with links</h1>
<p>Read the <a href="/docs/guide">relative guide</a> and the
<a href="sub/page.html">sub page</a>, or jump to <a href="#top">the top</a>.
The <a href="https://example.org/abs">absolute link</a> stays as it is.
Skip the <a href="javascript:alert(1)">script link</a>, the
<a href="mailto:someone@example.com">mail link</a>, the
<a href="data:text/html,hi">data link</a> and the
<a href="file:///etc/passwd">file link</a>.</p>
<p>Another paragraph with enough readable words to pass the extractor's minimum length.</p>
</article></body></html>"""


def test_only_absolute_web_links_are_stored() -> None:
    page = FetchedPage(
        url="http://example.com/old",
        final_url="https://example.com/blog/post",
        content_type="text/html",
        body=LINKS_HTML.encode(),
    )
    text = extract_readable(page).text
    assert "[relative guide](https://example.com/docs/guide)" in text
    assert "[sub page](https://example.com/blog/sub/page.html)" in text
    assert "[the top](https://example.com/blog/post#top)" in text
    assert "[absolute link](https://example.org/abs)" in text
    assert "script link" in text and "mail link" in text
    assert "[script link]" not in text and "[mail link]" not in text
    for scheme in ("javascript:", "mailto:", "data:", "file:"):
        assert scheme not in text.lower()
    targets = re.findall(r"\]\(<?([^)>\s]+)", text)
    assert targets and all(t.startswith(("http://", "https://")) for t in targets)


def test_github_fixture_draft_source_holds_readme_headings() -> None:
    assert len(GITHUB_PAGES) == 3
    for name, url in GITHUB_PAGES.items():
        body = (FIXTURES / name).read_bytes()
        html = body.decode("utf-8", errors="replace")
        tree = trafilatura.load_html(html)
        assert tree is not None
        headings = [
            " ".join(heading.text_content().split())
            for heading in tree.xpath(
                "//article//h1|//article//h2|//article//h3|"
                "//article//h4|//article//h5|//article//h6"
            )
            if heading.text_content().strip()
        ]
        assert len(headings) >= 3, name
        extracted = extract_readable(
            FetchedPage(url=url, final_url=url, content_type="text/html", body=body)
        ).text
        for heading in headings:
            assert heading in extracted, f"{name}: missing heading {heading!r}"
