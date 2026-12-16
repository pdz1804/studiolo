"""Files of a chat: the byte limit, the allowed types, and no way to reach another chat's file."""

import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast
from urllib.parse import quote
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic_ai.models.test import TestModel
from sqlalchemy import text
from tests.conftest import LiveServer

from studiolo.agents import run_store
from studiolo.api import create_app
from studiolo.api.app import default_registry
from studiolo.contracts.errors import AppError
from studiolo.contracts.permissions import Surface
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.modules.chat import files, stream
from studiolo.storage.uow import unit_of_work

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
PDF = b"%PDF-1.7\n" + b"0" * 32


def action(client: TestClient, name: str, body: dict[str, Any], status: int = 200) -> Any:
    res = client.post(f"/api/actions/{name}", json=body)
    assert res.status_code == status, res.text
    return res.json()


def new_chat(client: TestClient) -> str:
    return str(action(client, "chat.threads.create", {"agent_id": "librarian"})["id"])


def upload(
    client: TestClient, thread: str, name: str = "notes.txt", content: bytes = b"hello"
) -> Any:
    return client.post(f"/api/chat/{thread}/files?name={quote(name)}", content=content)


def added(
    client: TestClient, thread: str, name: str = "notes.txt", content: bytes = b"hello"
) -> str:
    res = upload(client, thread, name, content)
    assert res.status_code == 201, res.text
    return str(res.json()["id"])


def listed(client: TestClient, thread: str) -> list[str]:
    return [f["id"] for f in action(client, "chat.files.list", {"thread_id": thread})["files"]]


def on_disk(home: Path) -> list[str]:
    return sorted(p.name for p in (home / "attachments").iterdir())


def reading_images(client: TestClient, can: bool) -> None:
    action(
        client,
        "profiles.save",
        {"name": "fast", "provider": "openai", "model": "my-model", "can_read_images": can},
    )


def test_a_file_is_stored_by_id_listed_and_downloaded(
    client: TestClient, isolated_home: Path
) -> None:
    thread = new_chat(client)
    res = upload(client, thread, "../../Lecture notes.PDF", PDF)

    assert res.status_code == 201, res.text
    file = res.json()
    assert file["name"] == "Lecture notes.PDF"
    assert file["media_type"] == "application/pdf"
    assert file["size_bytes"] == len(PDF)
    assert file["pages"] is None
    assert file["message_id"] is None
    assert on_disk(isolated_home) == [str(UUID(file["id"]))]
    assert listed(client, thread) == [file["id"]]

    got = client.get(f"/api/chat/{thread}/files/{file['id']}")
    assert got.status_code == 200
    assert got.content == PDF


@pytest.mark.parametrize(
    ("name", "content", "media_type"),
    [
        ("a.pdf", PDF, "application/pdf"),
        ("a.docx", b"PK\x03\x04rest", files.MEDIA_TYPES[".docx"]),
        ("a.txt", b"plain", "text/plain; charset=utf-8"),
        ("a.md", b"<script>alert(1)</script>", "text/markdown; charset=utf-8"),
        ("a.csv", b"a,b\n1,2\n", "text/csv; charset=utf-8"),
        ('say "hi".txt', b"x", "text/plain; charset=utf-8"),
        ("bài giảng.txt", b"x", "text/plain; charset=utf-8"),
        ("a\r\nSet-Cookie: x=1.txt", b"x", "text/plain; charset=utf-8"),
    ],
)
def test_a_download_is_saved_never_run(
    client: TestClient, name: str, content: bytes, media_type: str
) -> None:
    thread = new_chat(client)
    file = added(client, thread, name, content)

    got = client.get(f"/api/chat/{thread}/files/{file}")

    assert got.headers["content-type"] == media_type
    assert got.headers["content-disposition"].startswith("attachment; filename")
    assert got.headers["x-content-type-options"] == "nosniff"
    assert got.headers["content-security-policy"] == "sandbox; default-src 'none'"
    assert "set-cookie" not in got.headers


@pytest.mark.parametrize(
    ("name", "content", "reason"),
    [
        ("page.html", b"<p>", "only PDF"),
        ("drawing.svg", b"<svg/>", "only PDF"),
        ("run.exe", b"MZ", "only PDF"),
        ("noextension", b"x", "only PDF"),
        ("", b"x", "only PDF"),
        ("x" * 256 + ".txt", b"x", "too long"),
        ("empty.txt", b"", "empty"),
        ("fake.pdf", b"<html>", "does not match"),
        ("fake.docx", b"<html>", "does not match"),
    ],
)
def test_other_files_are_refused(
    client: TestClient, isolated_home: Path, name: str, content: bytes, reason: str
) -> None:
    thread = new_chat(client)

    res = upload(client, thread, name, content)

    assert res.status_code == 422, res.text
    assert reason in res.json()["detail"]
    assert listed(client, thread) == []
    assert on_disk(isolated_home) == []


def pieces(total: int) -> Iterator[bytes]:
    step = 1024 * 1024
    for start in range(0, total, step):
        yield b"a" * min(step, total - start)


def test_exactly_20_mb_is_accepted(client: TestClient) -> None:
    thread = new_chat(client)

    res = client.post(f"/api/chat/{thread}/files?name=big.txt", content=pieces(files.MAX_BYTES))

    assert res.status_code == 201, res.text
    assert res.json()["size_bytes"] == 20 * 1024 * 1024


@pytest.mark.parametrize("claimed", ["10", str(20 * 1024 * 1024), "not a number", None])
def test_20_mb_and_one_byte_is_refused_whatever_the_header_says(
    client: TestClient, isolated_home: Path, claimed: str | None
) -> None:
    thread = new_chat(client)
    headers = {} if claimed is None else {"Content-Length": claimed}

    res = client.post(
        f"/api/chat/{thread}/files?name=big.txt",
        content=pieces(files.MAX_BYTES + 1),
        headers=headers,
    )

    assert res.status_code == 422, res.text
    assert "larger than 20 MB" in res.json()["detail"]
    assert listed(client, thread) == []
    assert on_disk(isolated_home) == []


def test_a_real_server_refuses_a_chunked_body_with_no_length(
    live_server: LiveServer, isolated_home: Path
) -> None:
    with httpx.Client(base_url=live_server.base, headers=live_server.headers, timeout=60) as http:
        thread = http.post("/api/actions/chat.threads.create", json={}).json()["id"]

        res = http.post(
            f"/api/chat/{thread}/files?name=big.txt", content=pieces(files.MAX_BYTES + 1)
        )

        assert res.status_code == 422, res.text
        assert on_disk(isolated_home) == []


def test_another_chats_file_is_refused_on_every_route_and_action(
    client: TestClient, isolated_home: Path
) -> None:
    mine, other = new_chat(client), new_chat(client)
    file = added(client, mine)

    assert client.get(f"/api/chat/{other}/files/{file}").status_code == 404
    action(client, "chat.files.remove", {"thread_id": other, "id": file}, status=404)
    assert listed(client, other) == []
    action(client, "chat.threads.delete", {"id": other})
    action(client, "chat.threads.purge", {"id": other})

    assert listed(client, mine) == [file]
    assert on_disk(isolated_home) == [file]


def test_removing_a_file_deletes_its_row_and_bytes(client: TestClient, isolated_home: Path) -> None:
    thread = new_chat(client)
    gone, kept = added(client, thread), added(client, thread)

    removed = action(client, "chat.files.remove", {"thread_id": thread, "id": gone})

    assert removed["id"] == gone
    assert listed(client, thread) == [kept]
    assert on_disk(isolated_home) == [kept]
    assert client.get(f"/api/chat/{thread}/files/{gone}").status_code == 404
    action(client, "chat.files.remove", {"thread_id": thread, "id": gone}, status=404)


def test_a_trashed_chat_keeps_its_files_and_takes_no_changes(
    client: TestClient, isolated_home: Path
) -> None:
    thread = new_chat(client)
    file = added(client, thread)
    action(client, "chat.threads.delete", {"id": thread})

    assert on_disk(isolated_home) == [file]
    assert listed(client, thread) == [file]
    assert upload(client, thread).status_code == 404
    action(client, "chat.files.remove", {"thread_id": thread, "id": file}, status=404)

    action(client, "chat.threads.restore", {"id": thread})
    assert client.get(f"/api/chat/{thread}/files/{file}").content == b"hello"


def test_delete_for_good_leaves_no_row_and_no_file(client: TestClient, isolated_home: Path) -> None:
    thread = new_chat(client)
    file = added(client, thread)
    added(client, thread)
    action(client, "chat.threads.purge", {"id": thread}, status=404)  # only from the trash
    action(client, "chat.threads.delete", {"id": thread})

    assert action(client, "chat.threads.purge", {"id": thread}) == {"id": thread}

    assert on_disk(isolated_home) == []
    assert action(client, "chat.threads.list", {})["trashed"] == []
    assert client.get(f"/api/chat/{thread}/files/{file}").status_code == 404
    action(client, "chat.files.list", {"thread_id": thread}, status=404)
    kernel = cast(Any, client.app).state.kernel
    with kernel.uow(write=False) as uow:
        assert uow.session.execute(text("SELECT COUNT(*) FROM chat_files")).scalar_one() == 0
    action(client, "chat.threads.purge", {"id": thread}, status=404)


def test_bytes_are_deleted_only_once_the_commit_happened(client: TestClient) -> None:
    engine = cast(Any, client.app).state.kernel.db.engine
    ran: list[str] = []
    with pytest.raises(RuntimeError), unit_of_work(engine) as uow:
        uow.after_commit(lambda: ran.append("rolled back"))
        raise RuntimeError
    with unit_of_work(engine) as uow:
        uow.after_commit(lambda: ran.append("committed"))
        assert ran == []
    assert ran == ["committed"]


def test_an_image_needs_a_model_that_reads_images(client: TestClient, isolated_home: Path) -> None:
    thread = new_chat(client)
    reading_images(client, False)

    res = upload(client, thread, "photo.png", PNG)

    assert res.status_code == 422, res.text
    assert "cannot read images" in res.json()["detail"]
    assert on_disk(isolated_home) == []

    reading_images(client, True)
    assert upload(client, thread, "photo.png", PNG).status_code == 201
    assert upload(client, thread, "fake.png", PDF).status_code == 422
    for name, content in (
        ("a.jpg", b"\xff\xd8\xff0"),
        ("a.gif", b"GIF89a0"),
        ("a.webp", b"RIFF0000WEBPVP8 "),
    ):
        assert upload(client, thread, name, content).status_code == 201, name


def test_an_upload_needs_a_live_chat(client: TestClient, isolated_home: Path) -> None:
    assert upload(client, str(uuid4())).status_code == 404
    assert on_disk(isolated_home) == []


def test_a_failing_task_after_commit_undoes_nothing(client: TestClient, tmp_path: Path) -> None:
    engine = cast(Any, client.app).state.kernel.db.engine
    written = tmp_path / "note.md"

    def fail() -> None:
        raise RuntimeError("after the commit")

    with unit_of_work(engine) as uow:
        uow.stage_write(written, b"kept")
        uow.after_commit(fail)

    assert written.read_bytes() == b"kept"


def kernel_of(client: TestClient) -> Kernel:
    return cast(Any, client.app).state.kernel


def test_a_file_held_open_while_removed_is_swept_later(
    client: TestClient, isolated_home: Path
) -> None:
    thread = new_chat(client)
    file = added(client, thread)

    with (isolated_home / "attachments" / file).open("rb"):
        action(client, "chat.files.remove", {"thread_id": thread, "id": file})
        if os.name == "nt":  # elsewhere an open file can be deleted
            assert on_disk(isolated_home) == [file]
    files.sweep(kernel_of(client))

    assert on_disk(isolated_home) == []


def test_startup_sweeps_what_a_crash_left(client: TestClient, isolated_home: Path) -> None:
    kept = added(client, new_chat(client))
    folder = isolated_home / "attachments"
    orphan, old_part, new_part = str(uuid4()), f".{uuid4()}.part", f".{uuid4()}.part"
    for name in (orphan, old_part, new_part, "not-ours.txt"):
        (folder / name).write_bytes(b"x")
    os.utime(folder / old_part, (0, 0))

    with TestClient(create_app(registry=default_registry())):
        pass

    assert on_disk(isolated_home) == sorted([kept, new_part, "not-ours.txt"])


def chat_run(kernel: Kernel, thread: str) -> UUID:
    return run_store.start_run(
        kernel, trigger="chat", agent_id="librarian", subject=thread, model_profile="fast"
    )


def rows(kernel: Kernel, table: str) -> int:
    with kernel.uow(write=False) as uow:
        return int(uow.session.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar_one())


def test_delete_for_good_takes_the_run_log_and_what_it_asked(client: TestClient) -> None:
    kernel = kernel_of(client)
    thread = new_chat(client)
    run = chat_run(kernel, thread)
    run_store.record_step(kernel, run, "tool_result", "files.read", "secret", "secret" * 999)
    asked = CallerContext(surface=Surface.AGENT, actor="agent:librarian", run_id=run)
    held = []
    for path in ("a.md", "b.md"):
        note = {"path": path, "title": "secret", "body": "secret"}
        result = invoke(kernel, "test.write_note", note, asked)
        assert result.approval is not None
        held.append(str(result.approval.approval_id))
    action(client, "approvals.decide", {"approval_id": held[0], "decision": "approve"})
    run_store.finish_run(kernel, run, RunStatus.SUCCEEDED)
    action(client, "chat.threads.delete", {"id": thread})

    action(client, "chat.threads.purge", {"id": thread})

    assert rows(kernel, "runs") == 0
    assert rows(kernel, "run_steps") == 0
    after = action(client, "approvals.list", {})["approvals"]
    assert {a["id"]: a["status"] for a in after} == {held[0]: "approved", held[1]: "denied"}
    assert "secret" not in str(after)
    for approval in held:
        action(client, "approvals.get", {"approval_id": approval})


def test_delete_for_good_waits_for_a_run_that_is_going(
    client: TestClient, isolated_home: Path
) -> None:
    kernel = kernel_of(client)
    thread = new_chat(client)
    file = added(client, thread)
    chat_run(kernel, thread)
    action(client, "chat.threads.delete", {"id": thread})

    action(client, "chat.threads.purge", {"id": thread}, status=409)

    assert rows(kernel, "runs") == 1
    assert on_disk(isolated_home) == [file]


def test_a_turn_being_prepared_gets_no_run_for_a_purged_chat(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    kernel = kernel_of(client)
    thread = new_chat(client)

    def purge_meanwhile(*_: object, **__: object) -> TestModel:
        action(client, "chat.threads.delete", {"id": thread})
        action(client, "chat.threads.purge", {"id": thread})
        return TestModel()

    monkeypatch.setattr(stream, "build_model", purge_meanwhile)

    with pytest.raises(AppError, match="not found"):
        stream.prepare(kernel, UUID(thread), None)

    assert rows(kernel, "runs") == 0
