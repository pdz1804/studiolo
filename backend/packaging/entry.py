"""Frozen entry point for the desktop sidecar: the same `studiolo` CLI, with the SPA bundled."""

import multiprocessing
import os
import sys
from pathlib import Path

from studiolo.api.static import STATIC_DIR_ENV
from studiolo.cli.main import app
from studiolo.storage.document_text import CHILD_FLAG


def main() -> None:
    """Point the server at the bundled frontend, then hand over to the CLI."""
    if sys.argv[1:] == [CHILD_FLAG]:  # started to read one attached file
        from studiolo.storage.document_extract import main as read_document

        read_document()
        return
    bundle = getattr(sys, "_MEIPASS", None)
    if bundle is not None and not os.environ.get(STATIC_DIR_ENV):
        os.environ[STATIC_DIR_ENV] = str(Path(bundle) / "frontend_dist")
    app()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
