"""Test-only server for the browser capture end-to-end test (never packaged, never in `serve`).

It is the real app with two collaborators swapped in code: a fetcher that may reach loopback (so
the test can serve a fixture page) and a scripted model that drafts one note. The production
`create_app()` default stays `HttpFetcher(allow_private=False)` (asserted in test_hardening).

Run: `uv run python -m tests.e2e_server --port 8767 --static-dir <built frontend>`.
The data dir must be a throwaway under the OS temp dir; anything else is refused.
"""

import argparse
import os
import sys
import tempfile
import threading
from pathlib import Path

import uvicorn
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.models.function import AgentInfo, FunctionModel
from tests.lib_helpers import draft_then_done

from studiolo.api import create_app
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.storage.paths import HOME_ENV

LOOPBACK_HOST = "127.0.0.1"
# A fixture page containing this text makes the scripted model fail once, so the browser test can
# press Retry and watch the second attempt draft.
FAIL_ONCE_MARKER = "FAIL-ONCE-MARKER"
_failed_once = threading.Event()


def model_that_fails_once_for_the_marked_page() -> FunctionModel:
    """Draft like the default model, except the first request that sees the marker errors out."""
    inner = draft_then_done()

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompt = " ".join(str(getattr(p, "content", "")) for m in messages for p in m.parts)
        if FAIL_ONCE_MARKER in prompt and not _failed_once.is_set():
            _failed_once.set()
            raise RuntimeError("scripted provider outage at api.internal.test")
        assert inner.function is not None
        return inner.function(messages, info)  # type: ignore[return-value]

    return FunctionModel(respond)


def require_temp_home() -> Path:
    """Return STUDIOLO_HOME, refusing to run unless it is set and inside the OS temp dir."""
    raw = os.environ.get(HOME_ENV, "").strip()
    if not raw:
        raise SystemExit(f"{HOME_ENV} must point at a throwaway directory under the OS temp dir")
    home = Path(raw).resolve()
    temp = Path(tempfile.gettempdir()).resolve()
    if not home.is_relative_to(temp):
        raise SystemExit(f"refusing to start: {home} is not under the OS temp dir {temp}")
    return home


def main(argv: list[str] | None = None) -> None:
    """Parse arguments and serve on loopback."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--static-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    home = require_temp_home()
    app = create_app(
        home,
        serve_port=args.port,
        static_dir=args.static_dir,
        fetcher=HttpFetcher(allow_private=True),
        model_factory=model_that_fails_once_for_the_marked_page,
    )
    uvicorn.run(app, host=LOOPBACK_HOST, port=args.port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
