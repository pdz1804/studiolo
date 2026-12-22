"""Search by meaning: off is keyword only, on embeds with the local model and fuses results."""

import math
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import ClassVar

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from tests.lib_helpers import call

from studiolo.api.app import create_app, default_registry
from studiolo.kernel import EmbeddingWorker, Kernel
from studiolo.storage import local_model
from studiolo.storage.paths import StudioloHome

AXES = ("fruit", "animal", "vehicle")
SYNONYMS = {
    "apple": "fruit",
    "táo": "fruit",
    "quả": "fruit",
    "kitten": "animal",
    "mèo": "animal",
    "car": "vehicle",
}


class LocalStubEmbedder:
    """A small stand-in for the pinned local model, mapping words across languages."""

    def __init__(self, model_id: str = "local-meaning-v1", ready: bool = True) -> None:
        self.model_id = model_id
        self._ready = ready
        self.unloaded = False

    def ready(self) -> bool:
        return self._ready

    def install(self) -> None:
        self._ready = True

    def unload(self) -> None:
        self.unloaded = True

    def embed(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for item in texts:
            vector = [0.05] * len(AXES)
            for word in item.lower().replace(".", " ").split():
                axis = SYNONYMS.get(word, word)
                if axis in AXES:
                    vector[AXES.index(axis)] += 1.0
            norm = math.sqrt(sum(v * v for v in vector))
            out.append([v / norm for v in vector])
        return out


@pytest.fixture
def stub() -> LocalStubEmbedder:
    return LocalStubEmbedder()


@pytest.fixture
def meaning_kernel(isolated_home: Path, stub: LocalStubEmbedder) -> Iterator[Kernel]:
    kernel = Kernel(StudioloHome.resolve(), default_registry(), local_model=stub)
    yield kernel
    kernel.close()


def wait_until(condition: Callable[[], bool], seconds: float = 5.0) -> None:
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            raise AssertionError("timed out waiting")
        time.sleep(0.01)


def chunk_models(kernel: Kernel) -> list[str]:
    with kernel.uow(write=False) as uow:
        rows = uow.session.execute(text("SELECT DISTINCT embedding_model_id FROM chunks")).all()
    return [row[0] for row in rows]


def test_search_by_meaning_is_off_by_default_and_keyword_only(meaning_kernel: Kernel) -> None:
    settings = call(meaning_kernel, "settings.search.get")
    assert settings.enabled is False
    assert settings.model_ready is True
    assert settings.total_bytes > 0

    note = call(meaning_kernel, "library.notes.create", {"title": "Apple pie", "body": "An apple."})
    assert EmbeddingWorker(meaning_kernel).drain() == 0
    result = call(meaning_kernel, "search.query", {"q": "táo"})
    assert result.mode == "keyword" and result.hits == []
    found = call(meaning_kernel, "search.query", {"q": "apple"})
    assert found.mode == "keyword" and [hit.note_id for hit in found.hits] == [note.id]


def test_turning_on_embeds_with_the_local_model_and_finds_across_languages(
    meaning_kernel: Kernel, stub: LocalStubEmbedder
) -> None:
    apple = call(
        meaning_kernel, "library.notes.create", {"title": "Apple pie", "body": "An apple a day."}
    )
    call(meaning_kernel, "library.notes.create", {"title": "Garage", "body": "A car waits."})
    turned_on = call(meaning_kernel, "settings.search.set", {"enabled": True})
    assert turned_on.enabled is True and turned_on.model_ready is True

    assert EmbeddingWorker(meaning_kernel).drain() == 2
    with meaning_kernel.uow(write=False) as uow:
        models = uow.session.execute(text("SELECT DISTINCT embedding_model_id FROM chunks")).all()
    assert [row[0] for row in models] == [stub.model_id]

    result = call(meaning_kernel, "search.query", {"q": "táo"})
    assert result.mode == "hybrid"
    assert result.hits[0].note_id == apple.id and result.hits[0].origin == "vector"
    both = call(meaning_kernel, "search.query", {"q": "apple"})
    assert both.hits[0].note_id == apple.id and both.hits[0].origin == "both"


def test_turning_off_returns_to_keyword_only(meaning_kernel: Kernel) -> None:
    apple = call(
        meaning_kernel, "library.notes.create", {"title": "Apple pie", "body": "An apple."}
    )
    call(meaning_kernel, "settings.search.set", {"enabled": True})
    assert EmbeddingWorker(meaning_kernel).drain() == 1
    assert call(meaning_kernel, "search.query", {"q": "táo"}).hits[0].note_id == apple.id

    turned_off = call(meaning_kernel, "settings.search.set", {"enabled": False})
    assert turned_off.enabled is False
    result = call(meaning_kernel, "search.query", {"q": "táo"})
    assert result.mode == "keyword" and result.hits == []
    found = call(meaning_kernel, "search.query", {"q": "apple"})
    assert found.mode == "keyword" and [hit.note_id for hit in found.hits] == [apple.id]


def test_the_switch_survives_a_restart(isolated_home: Path) -> None:
    first = Kernel(StudioloHome.resolve(), default_registry(), local_model=LocalStubEmbedder())
    try:
        call(first, "settings.search.set", {"enabled": True})
        assert call(first, "system.info").search_mode == "hybrid"
    finally:
        first.close()
    second = Kernel(StudioloHome.resolve(), default_registry(), local_model=LocalStubEmbedder())
    try:
        assert call(second, "settings.search.get").enabled is True
        assert call(second, "system.info").search_mode == "hybrid"
        call(second, "settings.search.set", {"enabled": False})
        assert call(second, "system.info").search_mode == "keyword"
    finally:
        second.close()


def test_model_progress_reports_partial_download(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from studiolo.modules.settings import search as settings_search

    files = (local_model.ModelFile("model.onnx", "onnx/m.onnx", 1000, "0" * 64),)
    monkeypatch.setattr(settings_search, "FILES", files)
    kernel = Kernel(
        StudioloHome.resolve(), default_registry(),
        local_model=LocalStubEmbedder(ready=False),
    )  # fmt: skip
    try:
        folder = kernel.model_folder
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "model.onnx.part").write_bytes(b"x" * 250)
        status = call(kernel, "settings.search.get")
        assert status.model_ready is False
        assert status.downloading is False and status.error is None
        assert status.downloaded_bytes == 250 and status.total_bytes == 1000
    finally:
        kernel.close()


def test_turning_on_wakes_a_running_embedding_worker(
    isolated_home: Path, stub: LocalStubEmbedder
) -> None:
    kernel = Kernel(StudioloHome.resolve(), default_registry(), local_model=stub)
    worker = EmbeddingWorker(kernel)
    kernel.embedding_wake = worker.wake
    worker.start()
    try:
        apple = call(kernel, "library.notes.create", {"title": "Apple pie", "body": "An apple."})
        call(kernel, "settings.search.set", {"enabled": True})
        wait_until(lambda: chunk_models(kernel) == [stub.model_id])
        result = call(kernel, "search.query", {"q": "táo"})
        assert result.mode == "hybrid"
        assert result.hits[0].note_id == apple.id and result.hits[0].origin == "vector"
    finally:
        worker.stop()
        kernel.close()


def test_download_completion_wakes_the_worker(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stub = LocalStubEmbedder(ready=False)
    kernel = Kernel(StudioloHome.resolve(), default_registry(), local_model=stub)
    worker = EmbeddingWorker(kernel)
    kernel.embedding_wake = worker.wake
    worker.start()

    def install(folder: Path, transport: object = None, cancel: object = None) -> bool:
        stub.install()
        return True

    monkeypatch.setattr(local_model, "download", install)
    try:
        apple = call(kernel, "library.notes.create", {"title": "Apple pie", "body": "An apple."})
        call(kernel, "settings.search.set", {"enabled": True})
        wait_until(lambda: chunk_models(kernel) == [stub.model_id])
        result = call(kernel, "search.query", {"q": "táo"})
        assert result.mode == "hybrid" and result.hits[0].note_id == apple.id
        assert call(kernel, "settings.search.get").model_ready is True
    finally:
        worker.stop()
        kernel.close()


def test_a_failed_download_is_reported_and_can_retry(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stub = LocalStubEmbedder(ready=False)
    kernel = Kernel(StudioloHome.resolve(), default_registry(), local_model=stub)
    attempts: list[str] = []
    proceed = threading.Event()

    def failing(folder: Path, transport: object = None, cancel: object = None) -> bool:
        attempts.append("fail")
        raise OSError("disk full")

    def succeeding(folder: Path, transport: object = None, cancel: object = None) -> bool:
        attempts.append("ok")
        assert proceed.wait(5)
        stub.install()
        return True

    monkeypatch.setattr(local_model, "download", failing)
    try:
        call(kernel, "settings.search.set", {"enabled": True})
        wait_until(lambda: not kernel.model_downloading and kernel.model_download_error is not None)
        failed = call(kernel, "settings.search.get")
        assert failed.enabled is True and failed.model_ready is False
        assert failed.downloading is False
        assert failed.error is not None and "disk full" in failed.error

        monkeypatch.setattr(local_model, "download", succeeding)
        retry = call(kernel, "settings.search.set", {"enabled": True})
        assert retry.downloading is True and retry.error is None
        proceed.set()
        wait_until(lambda: stub.ready() and not kernel.model_downloading)
        assert attempts == ["fail", "ok"]
        status = call(kernel, "settings.search.get")
        assert status.model_ready is True and status.downloading is False and status.error is None
    finally:
        proceed.set()
        kernel.close()


def test_turning_off_stops_a_running_download(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stub = LocalStubEmbedder(ready=False)
    kernel = Kernel(StudioloHome.resolve(), default_registry(), local_model=stub)
    started = threading.Event()
    stopped = threading.Event()

    def slow(folder: Path, transport: object = None, cancel: object = None) -> bool:
        assert isinstance(cancel, threading.Event)
        started.set()
        if cancel.wait(5):
            stopped.set()
            raise local_model.DownloadStoppedError()
        raise AssertionError("the download was not stopped")

    monkeypatch.setattr(local_model, "download", slow)
    try:
        call(kernel, "settings.search.set", {"enabled": True})
        assert started.wait(5)
        turned_off = call(kernel, "settings.search.set", {"enabled": False})
        assert turned_off.downloading is False and turned_off.error is None
        assert stopped.wait(5)
    finally:
        kernel.close()


class SpyDownloader:
    instances: ClassVar[list["SpyDownloader"]] = []

    def __init__(self, *args: object, **kwargs: object) -> None:
        self.started = False
        self.running = False
        self.error: str | None = None
        SpyDownloader.instances.append(self)

    def start(self) -> None:
        self.started = True

    def stop(self) -> None:
        self.running = False


def test_app_startup_starts_no_download_when_search_by_meaning_is_off(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    SpyDownloader.instances = []
    monkeypatch.setattr("studiolo.kernel.kernel.ModelDownloader", SpyDownloader)
    app = create_app(registry=default_registry())
    with TestClient(app, base_url="http://localhost"):
        assert SpyDownloader.instances == []
        assert app.state.kernel.model_downloading is False  # type: ignore[attr-defined]


def test_app_startup_continues_a_missing_download_when_search_by_meaning_is_on(
    isolated_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    prep = Kernel(StudioloHome.resolve(), default_registry(), local_model=LocalStubEmbedder())
    try:
        call(prep, "settings.search.set", {"enabled": True})
    finally:
        prep.close()
    SpyDownloader.instances = []
    monkeypatch.setattr("studiolo.kernel.kernel.ModelDownloader", SpyDownloader)
    app = create_app(registry=default_registry())
    with TestClient(app, base_url="http://localhost"):
        assert len(SpyDownloader.instances) == 1
        assert SpyDownloader.instances[0].started is True
