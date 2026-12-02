"""Assemble the self-contained UI concept (concept/studiolo-app.html) from the shared app source.

Usage: python build.py   (run from any folder; paths are relative to this file)
"""
from pathlib import Path

SRC = Path(__file__).resolve().parent
OUT = SRC.parent

DIRECTIONS = {
    # The chosen direction (owner, 2026-12-02): 02 Vở Ô Li Notebook, light only.
    # Rejected and superseded directions are kept as frozen HTML in concept/ (v1-, v2-, v3-).
    "studiolo-app.html": {
        "title": "Studiolo",
        "direction": "Vở Ô Li Notebook",
        "skin": "skin-notebook.css",
        "fonts": "https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&family=Patrick+Hand&family=JetBrains+Mono:wght@400;500;600&display=swap",
    },
}


def build() -> None:
    shell = (SRC / "app-shell.html").read_text(encoding="utf-8")
    base = (SRC / "base.css").read_text(encoding="utf-8")
    script = (SRC / "app-core.js").read_text(encoding="utf-8")
    for name, d in DIRECTIONS.items():
        html = (shell.replace("{{TITLE}}", d["title"]).replace("{{FONTS}}", d["fonts"])
                .replace("{{DIRECTION}}", d["direction"])
                .replace("{{SKIN_CSS}}", (SRC / d["skin"]).read_text(encoding="utf-8"))
                .replace("{{BASE_CSS}}", base).replace("{{SCRIPT}}", script))
        (OUT / name).write_text(html, encoding="utf-8")
        print("built", OUT / name)


if __name__ == "__main__":
    build()
