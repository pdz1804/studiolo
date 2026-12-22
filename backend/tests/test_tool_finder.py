"""Finding tools by meaning: the guides, the index, the per-message choice and the local model."""

import asyncio
import hashlib
import math
import re
import threading
import time
import zlib
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo
from tests.lib_helpers import call, streaming_model
from tests.test_chat_runtime import Script, action, ask, chat, make_agent, new_thread, script

from studiolo.agents import specs, tool_index, tool_picker
from studiolo.agents.runtime import compose
from studiolo.agents.tool_guides import ToolGuide, guide_problems, load_guides
from studiolo.contracts.agents import EVERY_ACTION
from studiolo.kernel import Kernel
from studiolo.storage import local_model
from studiolo.storage.local_model import LocalEmbedder, ModelDownloader, ModelFile, download

__all__ = ["chat", "script"]  # fixtures
ALWAYS = {n.replace(".", "_") for n in tool_picker.ALWAYS}


class WordModel:
    """A stand-in for the local model: texts that share words are close."""

    model_id = "words"

    def __init__(self, *, ready: bool = True, broken: bool = False) -> None:
        self.is_ready, self.broken = ready, broken
        self.asked: list[str] = []

    def ready(self) -> bool:
        return self.is_ready

    def unload(self) -> None:
        return

    def embed(self, texts: list[str]) -> list[list[float]]:
        if self.broken:
            raise RuntimeError("damaged file")
        self.asked += texts
        out: list[list[float]] = []
        for text in texts:
            vector = [0.0] * 512
            for word in re.findall(r"\w+", text.lower()):
                vector[zlib.crc32(word.encode()) % 512] += 1.0
            norm = math.sqrt(sum(v * v for v in vector)) or 1.0
            out.append([v / norm for v in vector])
        return out


@pytest.fixture
def words(monkeypatch: pytest.MonkeyPatch) -> WordModel:
    """The word model, with an index built by it."""
    model = WordModel()
    index = tool_index.parse(tool_index.render(tool_index.build(model, load_guides())))
    monkeypatch.setattr(tool_picker, "load_index", lambda: index)
    return model


def spy(seen: list[set[str]], *calls: tuple[str, dict[str, Any]]) -> Any:
    """Model that notes the tools it can call right now, makes `calls`, then answers."""
    count = {"n": 0}

    def function(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append({t.name for t in info.function_tools})
        count["n"] += 1
        if count["n"] <= len(calls):
            return ModelResponse(parts=[ToolCallPart(*calls[count["n"] - 1])])
        return ModelResponse(parts=[TextPart("ok")])

    return streaming_model(function)


def use(client: TestClient, model: WordModel) -> Kernel:
    kernel: Kernel = client.app.state.kernel  # type: ignore[attr-defined]
    kernel.local_model = model
    return kernel


def test_every_tool_and_skill_has_a_guide_and_the_index_is_current() -> None:
    from studiolo.api.app import default_registry

    assert guide_problems(default_registry(), load_guides()) == []
    index = tool_index.load_index()
    assert tool_index.stale_entries(index, load_guides(), LocalEmbedder(Path()).model_id) == []


def test_a_missing_guide_or_a_changed_text_is_reported() -> None:
    from studiolo.api.app import default_registry

    guides = dict(load_guides())
    removed = guides.pop("board.tasks.move")
    guides["board.tasks.fly"] = removed
    found = guide_problems(default_registry(), guides)
    assert any(p.startswith("board.tasks.move: no entry") for p in found)
    assert any(p.startswith("board.tasks.fly:") for p in found)
    edited = dict(load_guides())
    edited["search.query"] = edited["search.query"].model_copy(update={"vi": "Một câu khác hẳn."})
    index = tool_index.load_index()
    assert tool_index.stale_entries(index, edited, index.model_id) == ["search.query"]
    assert "another" in tool_index.stale_entries(index, edited, "another")[0]


def test_the_model_reads_the_guide_but_never_the_examples(kernel: Kernel) -> None:
    spec = specs.find(kernel.home, "studiolo").spec
    assert spec is not None
    tools = {t.name: t.description or "" for t in compose(kernel, spec).tools}
    guide = load_guides()["board.tasks.create"]
    assert guide.when in tools["board_tasks_create"]
    assert not any(e in text for text in tools.values() for e in guide.examples)


def test_the_default_assistant_may_use_every_agent_tool(kernel: Kernel) -> None:
    record = next(a for a in call(kernel, "agents.list").agents if a.id == "studiolo")
    exposed = {g.name for g in call(kernel, "agents.list").grantable}
    assert set(record.spec.allowed_actions) == exposed and EVERY_ACTION not in exposed
    copy = call(kernel, "agents.duplicate", {"id": "studiolo"})
    assert set(copy.spec.allowed_actions) == exposed


def test_a_message_starts_with_the_closest_tools(
    chat: TestClient, script: Script, words: WordModel
) -> None:
    use(chat, words)
    seen: list[set[str]] = []
    script.model = spy(seen)
    ask(chat, new_thread(chat, "studiolo"), "plan my revision session")
    everything = {t.replace(".", "_") for t in load_guides() if not t.startswith("skill:")}
    assert seen[0] >= ALWAYS | {"skills_open", "search_tools"}
    assert everything - seen[0], "nothing was left out"


def test_a_plain_statement_starts_with_memory_proposals(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(chat, words)
    monkeypatch.setattr(tool_picker, "PICKS", 0)
    seen: list[set[str]] = []
    script.model = spy(seen)
    ask(chat, new_thread(chat, "studiolo"), "I moved to Hanoi last week.")
    assert "memory_propose" in seen[0]
    assert "board_comments_add" not in seen[0]


def test_hidden_tools_are_found_during_the_answer(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(chat, words)
    monkeypatch.setattr(tool_picker, "PICKS", 1)
    seen: list[set[str]] = []
    script.model = spy(
        seen, ("search_tools", {"queries": ["leave a remark comment on the task"]}),
        ("board_comments_add", {"id": "x", "body": "hi"}),
    )  # fmt: skip
    ask(chat, new_thread(chat, "studiolo"), "zzz")
    assert "board_comments_add" not in seen[0]
    assert "board_comments_add" in seen[1]


def test_searching_tools_never_blocks_the_other_chats(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(chat, words)
    on_loop: list[bool] = []
    original = words.embed

    def embed(texts: list[str]) -> list[list[float]]:
        try:
            asyncio.get_running_loop()
            on_loop.append(True)
        except RuntimeError:
            on_loop.append(False)
        return original(texts)

    monkeypatch.setattr(words, "embed", embed)
    script.model = spy([], ("search_tools", {"queries": ["comment"]}))
    ask(chat, new_thread(chat, "studiolo"), "hello")
    assert on_loop == [False, False]  # once to pick, once to search


def test_a_failing_search_offers_every_tool(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(chat, words)
    monkeypatch.setattr(tool_picker, "PICKS", 0)
    monkeypatch.setattr(tool_picker, "SHOW_ALL", 0)
    monkeypatch.setattr(tool_picker, "ALWAYS", ())
    seen: list[set[str]] = []

    def function(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append({t.name for t in info.function_tools})
        if len(seen) == 1:
            words.broken = True
            return ModelResponse(parts=[ToolCallPart("search_tools", {"queries": ["anything"]})])
        return ModelResponse(parts=[TextPart("ok")])

    script.model = streaming_model(function)
    ask(chat, new_thread(chat, "studiolo"), "hello")
    everything = {t.replace(".", "_") for t in load_guides() if not t.startswith("skill:")}
    assert len(everything - seen[0]) > 10
    assert seen[1] >= everything


@pytest.mark.parametrize("model", [WordModel(ready=False), WordModel(broken=True)])
def test_without_a_working_model_every_tool_is_there(
    chat: TestClient, script: Script, words: WordModel, model: WordModel
) -> None:
    use(chat, model)
    seen: list[set[str]] = []
    script.model = spy(seen)
    ask(chat, new_thread(chat, "studiolo"), "hello")
    everything = {t.replace(".", "_") for t in load_guides() if not t.startswith("skill:")}
    assert seen[0] >= everything and "search_tools" not in seen[0]


def test_a_follow_up_keeps_the_subject_and_the_tools_already_used(
    chat: TestClient, script: Script, words: WordModel
) -> None:
    use(chat, words)
    seen: list[set[str]] = []
    thread = new_thread(chat, "studiolo")
    script.model = spy(seen, ("library_tags_list", {}))
    ask(chat, thread, "which topics and tags do my notes cover")
    words.asked.clear()
    script.model = spy(seen)
    ask(chat, thread, "and then?")
    assert words.asked == ["and then?", "which topics and tags do my notes cover"]
    assert "library_tags_list" in seen[-1]


def test_searching_never_offers_a_tool_the_agent_was_not_given(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(chat, words)
    monkeypatch.setattr(tool_picker, "SHOW_ALL", 1)
    monkeypatch.setattr(tool_picker, "PICKS", 1)
    agent = make_agent(chat, "Reader", ["search.query", "library.notes.get", "library.tags.list"])
    seen: list[set[str]] = []
    script.model = spy(seen, ("search_tools", {"queries": ["move the task, comment, create"]}))
    ask(chat, new_thread(chat, agent), "hello")
    allowed = {"search_query", "library_notes_get", "library_tags_list", "search_tools", "ask_user"}
    assert all(step <= allowed for step in seen)


def test_searching_never_offers_dangerous_tools_once_untrusted_content_is_in(
    chat: TestClient, script: Script, words: WordModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    from studiolo.modules.chat import store as chat_store

    kernel = use(chat, words)
    monkeypatch.setattr(tool_picker, "SHOW_ALL", 1)
    agent = make_agent(chat, "Risky", ["test.dangerous", "library.tags.list", "search.query"])
    thread = new_thread(chat, agent)
    seen: list[set[str]] = []
    script.model = spy(seen)
    ask(chat, thread, "hello")
    assert "test_dangerous" in seen[-1]
    from uuid import UUID

    chat_store.mark_tainted(kernel, UUID(thread))
    script.model = spy(seen, ("search_tools", {"queries": ["dangerous"]}))
    ask(chat, thread, "again")
    assert "test_dangerous" not in seen[-2] | seen[-1]


def test_skills_that_fit_are_named_and_can_be_opened(
    chat: TestClient, script: Script, words: WordModel
) -> None:
    use(chat, words)
    prompts: list[str] = []

    def function(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.append(info.instructions or "")
        if len(prompts) == 1:
            return ModelResponse(parts=[ToolCallPart("skills_open", {"id": "weekly-digest"})])
        return ModelResponse(parts=[TextPart(str(messages[-1].parts[0].content))])  # type: ignore[union-attr]

    script.model = streaming_model(function)
    frames = ask(chat, new_thread(chat, "studiolo"), "write my weekly report")
    assert "- weekly-digest:" in prompts[0]
    answer = "".join(
        f["delta"] for f in frames if isinstance(f, dict) and f.get("type") == "text-delta"
    )
    assert "library_draft exactly once" in answer


def test_a_skill_of_yours_is_found_by_its_description(chat: TestClient, words: WordModel) -> None:
    kernel = use(chat, words)
    action(
        chat, "skills.save",
        {"name": "Recipe helper", "description": "Turn a cooking video into a recipe",
         "body": "Do it."},
    )  # fmt: skip
    texts = tool_picker.usable_skills(kernel, [])
    granted = [a for a in load_guides() if not a.startswith("skill:")]
    picks = tool_picker.pick_for_run(
        kernel, granted, texts, "turn this cooking video into a recipe"
    )
    assert picks is not None and picks.skills[0] == "recipe-helper"


def test_the_assistant_can_propose_a_new_due_date(
    chat: TestClient, script: Script, words: WordModel
) -> None:
    use(chat, words)
    task = action(chat, "board.tasks.create", {"title": "Read the paper"})
    change = {"id": task["id"], "expected_version": task["version"], "due": "2026-12-18"}
    script.model = spy([], ("board_tasks_update", change))
    ask(chat, new_thread(chat, "studiolo"), "move the deadline of the paper, change due date")
    assert action(chat, "board.tasks.get", {"id": task["id"]})["due"] is None
    held = action(chat, "approvals.list")["approvals"][0]
    action(chat, "approvals.decide", {"approval_id": held["id"], "decision": "approve"})
    assert action(chat, "board.tasks.get", {"id": task["id"]})["due"] == "2026-12-18"


# --- the local model's files -------------------------------------------------------------------


def pinned(monkeypatch: pytest.MonkeyPatch, body: bytes, sha: str | None = None) -> None:
    digest = sha or hashlib.sha256(body).hexdigest()
    files = (ModelFile("model.onnx", "onnx/m.onnx", len(body), digest),)
    monkeypatch.setattr(local_model, "FILES", files)


def test_the_model_is_downloaded_once_and_checked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"weights")
    hits: list[str] = []

    def serve(request: httpx.Request) -> httpx.Response:
        hits.append(str(request.url))
        return httpx.Response(200, content=b"weights")

    for _ in range(2):
        download(tmp_path, transport=httpx.MockTransport(serve))
    assert len(hits) == 1 and local_model.REVISION in hits[0]
    assert LocalEmbedder(tmp_path).ready()


def test_a_tampered_download_is_thrown_away(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"weights", sha="0" * 64)
    transport = httpx.MockTransport(lambda _: httpx.Response(200, content=b"weights"))
    with pytest.raises(ValueError, match="published hash"):
        download(tmp_path, transport=transport)
    assert list(tmp_path.iterdir()) == [] and not LocalEmbedder(tmp_path).ready()


def test_a_failed_download_never_reaches_the_owner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def offline(*_args: object) -> None:
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(local_model, "download", offline)
    worker = ModelDownloader(tmp_path)
    worker.start()
    deadline = time.monotonic() + 5
    while not caplog.records and time.monotonic() < deadline:
        time.sleep(0.01)
    assert "try again later" in caplog.text


def test_an_endless_download_is_cut_off(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pinned(monkeypatch, b"weights")
    (tmp_path / "model.onnx.1.part").write_bytes(b"left over")
    blocks: list[int] = []

    def endless() -> Iterator[bytes]:
        for n in range(1000):
            blocks.append(n)
            yield b"x" * (1 << 20)

    transport = httpx.MockTransport(lambda _: httpx.Response(200, content=endless()))
    with pytest.raises(ValueError, match="published hash"):
        download(tmp_path, transport=transport)
    assert len(blocks) < 5 and list(tmp_path.iterdir()) == []


def test_a_stopped_download_leaves_no_partial_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"x" * (3 << 20))
    cancel = threading.Event()
    blocks: list[int] = []

    def stream() -> Iterator[bytes]:
        for n in range(10):
            blocks.append(n)
            if n == 1:
                cancel.set()
            yield b"x" * (1 << 20)

    transport = httpx.MockTransport(lambda _: httpx.Response(200, content=stream()))
    with pytest.raises(local_model.DownloadStoppedError):
        download(tmp_path, transport=transport, cancel=cancel)
    assert len(blocks) < 5 and list(tmp_path.iterdir()) == []


def test_a_damaged_model_is_refused_and_fetched_again_later(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"weights")
    (tmp_path / "model.onnx").write_bytes(b"w3ights")  # same size, other content
    model = LocalEmbedder(tmp_path)
    assert model.ready()
    with pytest.raises(ValueError, match="published hash"):
        model.embed(["hello"])
    assert not model.ready()


def test_an_idle_model_gives_its_memory_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import numpy as np

    class Encoding:
        ids: tuple[int, ...] = (5, 6)
        attention_mask: tuple[int, ...] = (1, 1)

    class Tokenizer:
        def encode_batch(self, texts: list[str]) -> list[Encoding]:
            return [Encoding() for _ in texts]

    class Session:
        def run(self, _names: None, feeds: dict[str, Any]) -> list[Any]:
            return [np.ones((*feeds["input_ids"].shape, 4), dtype=np.float32)]

    loads: list[int] = []

    def load(_self: LocalEmbedder) -> tuple[Any, Any]:
        loads.append(1)
        return Tokenizer(), Session()

    monkeypatch.setattr(LocalEmbedder, "_load", load)
    model = LocalEmbedder(tmp_path, idle_seconds=0.05)
    assert model.embed(["a", "b"]) == [[0.5] * 4, [0.5] * 4] and model.loaded
    deadline = time.monotonic() + 5
    while model.loaded and time.monotonic() < deadline:
        time.sleep(0.01)
    assert not model.loaded
    model.embed(["c"])
    model.unload()
    assert len(loads) == 2 and not model.loaded


def test_guides_refuse_unknown_fields() -> None:
    with pytest.raises(ValueError, match="extra"):
        ToolGuide.model_validate({**load_guides()["search.query"].model_dump(), "secret": 1})


def test_a_second_download_leaves_a_running_one_alone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"weights")
    folder = tmp_path / "model"
    half_sent, go_on = threading.Event(), threading.Event()

    def slow() -> Iterator[bytes]:
        yield b"wei"
        half_sent.set()
        assert go_on.wait(10)
        yield b"ghts"

    first_result: list[bool] = []
    first = threading.Thread(
        target=lambda: first_result.append(
            download(
                folder, transport=httpx.MockTransport(lambda _: httpx.Response(200, content=slow()))
            )
        )
    )
    first.start()
    assert half_sent.wait(10)
    in_progress = list(folder.glob("*.part"))
    assert in_progress, "the first download writes its partial file before it is held"

    def must_not_fetch(_: httpx.Request) -> httpx.Response:
        raise AssertionError("the second download fetched while the first was running")

    assert download(folder, transport=httpx.MockTransport(must_not_fetch)) is False
    assert list(folder.glob("*.part")) == in_progress
    go_on.set()
    first.join(10)
    assert first_result == [True]
    assert LocalEmbedder(folder).ready() and not list(folder.glob("*.part"))


def test_a_waiting_downloader_takes_over_when_the_first_download_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned(monkeypatch, b"weights")
    monkeypatch.setattr(local_model, "WAIT_SECONDS", 0.05)
    folder = tmp_path / "model"
    half_sent, go_on = threading.Event(), threading.Event()

    def dies() -> Iterator[bytes]:
        yield b"wei"
        half_sent.set()
        assert go_on.wait(10)
        raise httpx.ReadError("connection lost")

    first_error: list[Exception] = []

    def first_download() -> None:
        try:
            download(folder, httpx.MockTransport(lambda _: httpx.Response(200, content=dies())))
        except httpx.ReadError as exc:
            first_error.append(exc)

    first = threading.Thread(target=first_download)
    first.start()
    assert half_sent.wait(10)
    waiting = ModelDownloader(
        folder, transport=httpx.MockTransport(lambda _: httpx.Response(200, content=b"weights"))
    )
    waiting.start()
    time.sleep(0.2)
    assert not LocalEmbedder(folder).ready()  # still waiting for the first one
    go_on.set()
    first.join(10)
    assert len(first_error) == 1  # the first download really failed
    deadline = time.monotonic() + 10
    while not LocalEmbedder(folder).ready() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert LocalEmbedder(folder).ready()
