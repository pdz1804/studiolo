"""Shared fixtures: every test gets its own data dir, so nothing touches the real user profile."""

import socket
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
import uvicorn
from fastapi.testclient import TestClient
from pydantic_ai.models import Model
from tests.helpers import register_test_actions
from tests.memory_keyring import MemoryKeyring, install_memory_keyring

from studiolo.agents.profiles import forget_refusals
from studiolo.api import create_app
from studiolo.api.app import default_registry
from studiolo.kernel import ActionRegistry, Kernel
from studiolo.storage.paths import HOME_ENV, StudioloHome


@pytest.fixture(autouse=True)
def memory_keyring() -> MemoryKeyring:
    """Every test gets an empty in-memory keychain; the real one is never touched."""
    return install_memory_keyring()


@pytest.fixture(autouse=True)
def no_remembered_refusals() -> None:
    """A refusal one test saw is not remembered by the next (the app forgets on restart)."""
    forget_refusals()


@pytest.fixture(autouse=True)
def isolated_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Point STUDIOLO_HOME at a per-test temp dir (tests never use the real data dir)."""
    home = tmp_path / "home"
    monkeypatch.setenv(HOME_ENV, str(home))
    return home


@pytest.fixture
def registry() -> ActionRegistry:
    """The kernel's actions plus the test-only actions."""
    reg = default_registry()
    register_test_actions(reg)
    return reg


@pytest.fixture
def kernel(isolated_home: Path, registry: ActionRegistry) -> Iterator[Kernel]:
    """An open kernel on the temp data dir."""
    k = Kernel(StudioloHome.resolve(), registry)
    yield k
    k.close()


@pytest.fixture
def client(registry: ActionRegistry) -> Iterator[TestClient]:
    """Authenticated TestClient with the lifespan running."""
    app = create_app(registry=registry)
    with TestClient(app, base_url="http://localhost") as c:
        c.headers["Authorization"] = f"Bearer {app.state.token}"
        yield c


class LiveServer:
    """A real uvicorn server on a free loopback port (TestClient cannot stream forever)."""

    def __init__(
        self,
        registry: ActionRegistry,
        static_dir: Path | None = None,
        model_resolver: Callable[[str], Model] | None = None,
    ) -> None:
        """Pick a free port and build the app that expects it as its origin."""
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port: int = sock.getsockname()[1]
        self.app = create_app(
            serve_port=self.port,
            registry=registry,
            static_dir=static_dir,
            model_resolver=model_resolver,
        )
        self.base = f"http://127.0.0.1:{self.port}"
        self.headers = {"Authorization": f"Bearer {self.app.state.token}"}
        config = uvicorn.Config(self.app, host="127.0.0.1", port=self.port, log_level="warning")
        self.server = uvicorn.Server(config)
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    def start(self) -> None:
        """Run the server and wait until it accepts connections."""
        self.thread.start()
        deadline = time.monotonic() + 15
        while not self.server.started:
            if time.monotonic() > deadline:
                raise RuntimeError("server did not start")
            time.sleep(0.05)

    def stop(self) -> None:
        """Ask the server to exit and wait for it."""
        self.server.should_exit = True
        self.thread.join(timeout=15)


@pytest.fixture
def live_server(registry: ActionRegistry) -> Iterator[LiveServer]:
    """A running real server."""
    server = LiveServer(registry)
    server.start()
    yield server
    server.stop()


@pytest.fixture
def live_server_fast_heartbeat(
    registry: ActionRegistry, monkeypatch: pytest.MonkeyPatch
) -> Iterator[LiveServer]:
    """A running server whose SSE heartbeat and poll intervals are short."""
    monkeypatch.setattr("studiolo.api.events.HEARTBEAT_SECONDS", 0.3)
    monkeypatch.setattr("studiolo.api.events.POLL_SECONDS", 0.1)
    server = LiveServer(registry)
    server.start()
    yield server
    server.stop()
