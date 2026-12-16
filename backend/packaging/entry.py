"""Frozen entry point for the desktop sidecar: the same `studiolo` CLI, with the SPA bundled.

It is also the child process that reads one attached file, so nothing of the app is imported before
that is decided: it would count against the reader's time and memory caps.
"""

import multiprocessing
import os
import sys
from pathlib import Path

from studiolo.storage.document_text import CHILD_FLAG


def main() -> None:
    """Read one file when asked to; otherwise serve the bundled frontend through the CLI."""
    if sys.argv[1:] == [CHILD_FLAG]:
        from studiolo.storage.document_extract import main as read_document

        read_document()
        return
    from studiolo.api.static import STATIC_DIR_ENV
    from studiolo.cli.main import app

    bundle = getattr(sys, "_MEIPASS", None)
    if bundle is not None and not os.environ.get(STATIC_DIR_ENV):
        os.environ[STATIC_DIR_ENV] = str(Path(bundle) / "frontend_dist")
    app()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
