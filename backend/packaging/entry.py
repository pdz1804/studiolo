"""Frozen entry point for the desktop sidecar: the same `studiolo` CLI, with the SPA bundled."""

import multiprocessing
import os
import sys
from pathlib import Path

from studiolo.api.static import STATIC_DIR_ENV
from studiolo.cli.main import app


def main() -> None:
    """Point the server at the bundled frontend, then hand over to the CLI."""
    bundle = getattr(sys, "_MEIPASS", None)
    if bundle is not None and not os.environ.get(STATIC_DIR_ENV):
        os.environ[STATIC_DIR_ENV] = str(Path(bundle) / "frontend_dist")
    app()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
