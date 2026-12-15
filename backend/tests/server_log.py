"""Make the server log of the browser tests readable, and make its errors count.

Some tests break things on purpose. Their log lines shrink to one line marked as expected. Any other
error is also written to `server-errors.log` in the data dir, and the browser run fails if that
file exists (see frontend/e2e/global-setup.ts), even when every screen looked right.

Run the real command line with this log: `uv run python -m tests.server_log serve --port 8765`.
"""

import logging
import os
import sys
from pathlib import Path

from studiolo.storage.paths import HOME_ENV

ERRORS_FILE = "server-errors.log"
SCRIPTED_OUTAGE = "scripted provider outage"
# Windows only: when a browser cancels a request in flight (the Stop button does), asyncio logs the
# reset socket as an error. Nothing in the app failed; Linux, where CI runs, never logs it.
BROWSER_LEFT_LOGGER = "asyncio"


def browser_left(record: logging.LogRecord) -> bool:
    """Whether asyncio logged a connection reset: the browser dropped a request, not the app."""
    exc = record.exc_info[1] if record.exc_info else None
    return record.name == BROWSER_LEFT_LOGGER and isinstance(exc, ConnectionResetError)


class ServerLog(logging.StreamHandler):  # type: ignore[type-arg]
    """Print the log, shorten what a test caused, and keep every other error in a file."""

    def __init__(self, errors: Path, expected: tuple[str, ...]) -> None:
        super().__init__(sys.stderr)
        self.errors = errors
        self.expected = expected

    def format(self, record: logging.LogRecord) -> str:
        """Return the whole record, or one line when a test caused it."""
        text = super().format(record)
        if self.caused_by_a_test(text, record):
            return f"expected, a test causes this on purpose: {record.getMessage().splitlines()[0]}"
        return text

    def caused_by_a_test(self, text: str, record: logging.LogRecord) -> bool:
        """Whether the record names something only a test sets up, or a browser that left."""
        return browser_left(record) or any(mark in text for mark in self.expected)

    def emit(self, record: logging.LogRecord) -> None:
        """Print the record and keep it when it is a real error."""
        super().emit(record)
        text = super().format(record)
        if record.levelno >= logging.ERROR and not self.caused_by_a_test(text, record):
            with self.errors.open("a", encoding="utf-8") as out:
                out.write(f"{text}\n")


def watch_server_log() -> None:
    """Send everything the server logs through `ServerLog`."""
    home = Path(os.environ[HOME_ENV])
    home.mkdir(parents=True, exist_ok=True)
    fixture = f"127.0.0.1:{os.environ['STUDIOLO_FIXTURE_PORT']}"
    logging.getLogger().addHandler(ServerLog(home / ERRORS_FILE, (SCRIPTED_OUTAGE, fixture)))


if __name__ == "__main__":
    from studiolo.cli.main import app

    watch_server_log()
    app()
