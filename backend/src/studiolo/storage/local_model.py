"""The small local embedding model: one pinned, hash-checked download, loaded only while in use.

The app ships without it (it would add about 120 MB to every update) and fetches it once into the
data folder. Nothing may depend on it being there: callers check `ready()` and fall back.
"""

import contextlib
import hashlib
import importlib
import logging
import os
import sys
import threading
import time
from collections.abc import Callable, Generator
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import httpx

from studiolo.storage.embeddings import Embedder
from studiolo.storage.paths import StudioloHome

if sys.platform == "win32":
    import msvcrt
else:
    import fcntl

log = logging.getLogger(__name__)
MODEL_DIR_ENV = "STUDIOLO_MODEL_DIR"
MODEL_NAME = "paraphrase-multilingual-MiniLM-L12-v2"
REVISION = "e8f8c211226b894fcb81acc59f3b34ba3efd5f42"
MODEL_ID = f"{MODEL_NAME}@{REVISION[:8]}/quint8"
DIM = 384
MAX_TOKENS = 128
IDLE_SECONDS = 300.0  # the loaded model holds about 400 MB, so it is let go when nobody uses it
WAIT_SECONDS = 5.0  # how often a downloader checks whether another process has finished
LONG_WAIT_SECONDS = 600.0  # after this, say once that the other download is taking long
_BASE_URL = f"https://huggingface.co/sentence-transformers/{MODEL_NAME}/resolve/{REVISION}"
_PAD_ID = 1
_BATCH = 16


@dataclass(frozen=True)
class ModelFile:
    """One file of the model, pinned by its hash."""

    name: str
    remote: str
    size: int
    sha256: str


FILES = (
    ModelFile(
        "tokenizer.json", "tokenizer.json", 9_081_518,
        "2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8",
    ),
    ModelFile(
        "model.onnx", "onnx/model_quint8_avx2.onnx", 118_453_870,
        "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f",
    ),
)  # fmt: skip


def model_dir(home: StudioloHome) -> Path:
    """Where the model lives: `STUDIOLO_MODEL_DIR` (CI, tests) or the data folder."""
    override = os.environ.get(MODEL_DIR_ENV, "").strip()
    return Path(override) if override else home.root / "models" / f"minilm-{REVISION[:8]}"


def is_ready(folder: Path) -> bool:
    """Whether every file is there in full. Cheap: the hashes are checked when it is loaded."""
    for file in FILES:
        path = folder / file.name
        if not path.is_file() or path.stat().st_size != file.size:
            return False
    return True


@contextlib.contextmanager
def _download_lock(folder: Path) -> Generator[bool]:
    """Yield whether this process may download into `folder`; it may until the block ends.

    The lock is the operating system's, on a file next to the folder: it is released when the
    holder ends, even by a crash, so no timeout has to guess how long a slow download may take.
    Two threads of one process also exclude each other, because each opens the file anew.
    """
    with folder.with_name(f"{folder.name}.lock").open("a+b") as handle:
        try:
            if sys.platform == "win32":
                handle.seek(0)  # Windows locks bytes from the current position; unlock uses 0 too
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError):  # held by another process or thread
            yield False
            return
        try:
            yield True
        finally:
            if sys.platform == "win32":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            # flock is released when the file closes


class DownloadStoppedError(Exception):
    """The owner stopped the download before the files were complete."""


def _fetch(
    client: httpx.Client,
    file: ModelFile,
    folder: Path,
    cancel: threading.Event | None = None,
) -> None:
    temp = folder / f"{file.name}.part"
    digest = hashlib.sha256()
    size = 0
    cancelled = False
    with client.stream("GET", f"{_BASE_URL}/{file.remote}") as response:
        response.raise_for_status()
        with temp.open("wb") as out:
            for block in response.iter_bytes(1 << 20):
                if cancel is not None and cancel.is_set():
                    cancelled = True
                    break
                size += len(block)
                if size > file.size:
                    break  # not our file; the hash check below refuses it
                digest.update(block)
                out.write(block)
    if cancelled:
        temp.unlink(missing_ok=True)
        raise DownloadStoppedError(f"stopped fetching {file.name}")
    if size > file.size or digest.hexdigest() != file.sha256:
        temp.unlink(missing_ok=True)
        raise ValueError(f"{file.name} does not match its published hash")
    os.replace(temp, folder / file.name)


def download(
    folder: Path,
    transport: httpx.BaseTransport | None = None,
    cancel: threading.Event | None = None,
) -> bool:
    """Fetch the missing files; False when another process is fetching them right now.

    A file only gets its real name after its hash matched. `cancel` stops between blocks.
    """
    folder.mkdir(parents=True, exist_ok=True)
    with _download_lock(folder) as mine:
        if not mine:
            return False
        # Whoever wrote these no longer holds the lock, so the run that made them was cut off.
        for left_over in folder.glob("*.part"):
            with contextlib.suppress(OSError):  # a virus scanner may hold it; it is overwritten
                left_over.unlink()
        with httpx.Client(follow_redirects=True, timeout=60.0, transport=transport) as client:
            for file in FILES:
                if cancel is not None and cancel.is_set():
                    raise DownloadStoppedError("the download was stopped")
                path = folder / file.name
                if not path.is_file() or path.stat().st_size != file.size:
                    _fetch(client, file, folder, cancel)
    return True


def import_onnxruntime() -> Any:
    """Import ONNX Runtime with its own telemetry switched off.

    Official builds have telemetry on by default. The variable has to be set before the library
    starts; the call covers a process that had already imported it.
    """
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    ort: Any = importlib.import_module("onnxruntime")
    ort.disable_telemetry_events()
    return ort


class LocalModel(Embedder, Protocol):
    """An embedder that may not be installed yet and can give its memory back."""

    def ready(self) -> bool:
        """Whether `embed` can be called."""
        ...

    def unload(self) -> None:
        """Release the memory it holds."""
        ...


class LocalEmbedder:
    """Sentence vectors from the local model: loaded on first use, unloaded when idle."""

    def __init__(self, folder: Path, idle_seconds: float = IDLE_SECONDS) -> None:
        """Remember where the files are; nothing is loaded yet."""
        self.folder = folder
        self._idle = idle_seconds
        self._lock = threading.Lock()
        self._loaded: tuple[Any, Any] | None = None
        self._timer: threading.Timer | None = None

    @property
    def model_id(self) -> str:
        """The pinned model, revision and precision."""
        return MODEL_ID

    def ready(self) -> bool:
        """Whether the files are installed."""
        return is_ready(self.folder)

    @property
    def loaded(self) -> bool:
        """Whether the model is in memory right now."""
        return self._loaded is not None

    def _verify(self) -> None:
        """Refuse a damaged or swapped file, and remove it so the next start fetches it again."""
        for file in FILES:
            path = self.folder / file.name
            with path.open("rb") as stream:
                found = hashlib.file_digest(stream, "sha256").hexdigest()
            if found != file.sha256:
                path.unlink(missing_ok=True)
                raise ValueError(f"{file.name} does not match its published hash")

    def _load(self) -> tuple[Any, Any]:
        self._verify()
        ort = import_onnxruntime()
        tokenizers: Any = importlib.import_module("tokenizers")
        tokenizer = tokenizers.Tokenizer.from_file(str(self.folder / "tokenizer.json"))
        tokenizer.enable_truncation(MAX_TOKENS)
        tokenizer.enable_padding(pad_id=_PAD_ID, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        session = ort.InferenceSession(
            str(self.folder / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )
        return tokenizer, session

    def unload(self) -> None:
        """Let go of the model's memory; the next `embed` loads it again."""
        with self._lock:
            self._loaded = None
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None

    def _rearm(self) -> None:
        if self._timer is not None:
            self._timer.cancel()
        self._timer = threading.Timer(self._idle, self.unload)
        self._timer.daemon = True
        self._timer.start()

    def embed(self, texts: list[str]) -> list[list[float]]:
        """Embed texts, L2-normalized, in order."""
        np: Any = importlib.import_module("numpy")
        out: list[list[float]] = []
        with self._lock:
            if self._loaded is None:
                self._loaded = self._load()
            tokenizer, session = self._loaded
            for start in range(0, len(texts), _BATCH):
                encoded: list[Any] = tokenizer.encode_batch(texts[start : start + _BATCH])
                ids = np.array([e.ids for e in encoded], dtype=np.int64)
                mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
                feeds = {
                    "input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids),
                }  # fmt: skip
                hidden = session.run(None, feeds)[0]
                weights = mask[:, :, None]
                mean = (hidden * weights).sum(axis=1) / weights.sum(axis=1)
                out.extend((mean / np.linalg.norm(mean, axis=1, keepdims=True)).tolist())
            self._rearm()
        return out


class ModelDownloader:
    """Fetches the model in the background once, so the first chat never waits for it.

    While another process downloads, it waits and then takes over: the files are there and it
    stops, or that process failed and it downloads them itself. The thread ends with the app;
    the next start removes what it left and tries again.
    """

    def __init__(
        self,
        folder: Path,
        transport: httpx.BaseTransport | None = None,
        on_ready: Callable[[], None] | None = None,
    ) -> None:
        """Nothing starts until `start`; `on_ready` runs after the files are complete."""
        self._folder = folder
        self._transport = transport
        self._on_ready = on_ready
        self._stop = threading.Event()
        self._error: str | None = None
        self._thread = threading.Thread(target=self._run, name="model-download", daemon=True)

    @property
    def running(self) -> bool:
        """Whether the download thread is still working."""
        return self._thread.is_alive()

    @property
    def error(self) -> str | None:
        """Why the download failed, or None while it runs or after it succeeded."""
        return self._error

    def start(self) -> None:
        """Start the download unless the files are already there."""
        if not is_ready(self._folder):
            self._thread.start()

    def stop(self) -> None:
        """Ask a running download to stop between blocks."""
        self._stop.set()

    def _run(self) -> None:
        try:
            if not download(self._folder, self._transport, cancel=self._stop):
                log.info("another Studiolo is downloading the local model; waiting for it")
                started = time.monotonic()
                warned = False
                while not download(self._folder, self._transport, cancel=self._stop):
                    if self._stop.is_set():
                        return
                    if not warned and time.monotonic() - started > LONG_WAIT_SECONDS:
                        # A hung process can hold the lock; the system frees it when it ends.
                        warned = True
                        log.warning("still waiting for another Studiolo to download the model")
                    if self._stop.wait(WAIT_SECONDS):
                        return
        except DownloadStoppedError:
            log.info("the local model download was stopped")
            return
        except Exception as exc:  # offline, blocked or full disk: chat works without the model
            self._error = str(exc) or type(exc).__name__
            log.warning("the local model could not be downloaded, will try again later: %s", exc)
            return
        log.info("the local model is installed in %s", self._folder)
        if self._on_ready is not None:
            self._on_ready()
