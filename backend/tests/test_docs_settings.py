"""The settings pages named in the docs match the app's settings menu."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LAYOUT = ROOT / "frontend/src/features/settings/settings-layout.tsx"
DOCS = [
    ROOT / path
    for path in ("README.md", "docs/mcp.md", "docs/system-architecture.md", "docs/features.md")
]


def test_docs_name_the_current_settings_menu() -> None:
    layout = LAYOUT.read_text(encoding="utf-8")
    groups = set(re.findall(r'label: "([^"]+)",\s*links: \[', layout))
    pages = set(re.findall(r'\{ to: "[^"]+", label: "([^"]+)"', layout))
    assert groups and pages

    readme = DOCS[0].read_text(encoding="utf-8")
    bullet = next(line for line in readme.splitlines() if line.startswith("- **Settings**"))
    for label in groups | pages:
        assert label in bullet, label

    references = [
        ref
        for doc in DOCS
        for ref in re.findall(r"\*\*Settings > ([^*]+)\*\*", doc.read_text(encoding="utf-8"))
    ]
    assert references
    assert set(references) <= pages
