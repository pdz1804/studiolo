"""A chat's files: rows in SQLite, bytes in `<data>/attachments/<id>`.

The owner's file name is only ever shown, never used as a path. A file is reached through its chat:
every query names both ids, so another chat's file id is simply not found. A file without a row
is rubbish (removed, or left by a crash), and `sweep` deletes it.
"""

import asyncio
import time
import unicodedata
from collections.abc import AsyncIterator
from pathlib import Path, PurePosixPath
from uuid import UUID

import anyio
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import specs
from studiolo.agents.model_catalog import reads_images
from studiolo.agents.profile_store import resolve_profile
from studiolo.contracts.chat import ChatFile
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.kernel import Kernel
from studiolo.modules.chat import store
from studiolo.storage.outbox import enqueue
from studiolo.storage.paths import StudioloHome
from studiolo.storage.sqlutil import execute_dml
from studiolo.storage.uow import remove_file, replace_file

MAX_BYTES = 20 * 1024 * 1024
MAX_NAME_CHARS = 255
# Characters that are not seen but break lines or reorder text: controls, formats, separators.
UNSEEN = frozenset({"Cc", "Cf", "Zl", "Zp"})
# What may be attached. The type comes from here, never from what the client says. No HTML and no
# SVG: both can carry script.
MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
}
# How a file of each binary type starts: (offset, bytes), any one of which must match. An image is
# sent to the model under its type, so the name alone is not believed.
_SIGNATURES: dict[str, tuple[tuple[int, bytes], ...]] = {
    "application/pdf": ((0, b"%PDF-"),),
    MEDIA_TYPES[".docx"]: ((0, b"PK\x03\x04"),),
    "image/png": ((0, b"\x89PNG\r\n\x1a\n"),),
    "image/jpeg": ((0, b"\xff\xd8\xff"),),
    "image/gif": ((0, b"GIF87a"), (0, b"GIF89a")),
    "image/webp": ((8, b"WEBP"),),
}
_HEAD_BYTES = 16
# A part file older than this belongs to no upload still running: a crash left it.
STALE_PART_SECONDS = 60 * 60
_COLUMNS = "id, thread_id, name, media_type, size_bytes, pages, message_id, created"


def _file(row: tuple[object, ...]) -> ChatFile:
    return ChatFile.model_validate(dict(zip(_COLUMNS.split(", "), row, strict=True)))


def list_files(session: Session, thread_id: UUID) -> list[ChatFile]:
    """List a chat's files, oldest first."""
    rows = session.execute(
        text(f"SELECT {_COLUMNS} FROM chat_files WHERE thread_id = :t ORDER BY created, id"),
        {"t": str(thread_id)},
    ).all()
    return [_file(tuple(r)) for r in rows]


def get_file(session: Session, thread_id: UUID, file_id: UUID) -> ChatFile:
    """One file of this chat; another chat's file is not found."""
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM chat_files WHERE id = :f AND thread_id = :t"),
        {"f": str(file_id), "t": str(thread_id)},
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "file not found in this chat")
    return _file(tuple(row))


def delete_row(session: Session, thread_id: UUID, file_id: UUID) -> None:
    """Forget a file of this chat (its bytes are deleted after the commit)."""
    execute_dml(
        session,
        "DELETE FROM chat_files WHERE id = :f AND thread_id = :t",
        {"f": str(file_id), "t": str(thread_id)},
    )


def path_of(home: StudioloHome, file_id: UUID) -> Path:
    """Where a file's bytes live: its generated id, nothing from the owner."""
    return home.attachments_dir / str(file_id)


def _is_file_id(name: str) -> bool:
    try:
        return str(UUID(name)) == name
    except ValueError:
        return False


def _is_stale_part(path: Path) -> bool:
    name = path.name
    if not (name.startswith(".") and name.endswith(".part") and _is_file_id(name[1:-5])):
        return False
    try:
        return time.time() - path.stat().st_mtime > STALE_PART_SECONDS
    except OSError:
        return False  # it just moved or went away


def sweep(kernel: Kernel) -> None:
    """Delete every attachment no row points at, and part files a crash left behind.

    Run at startup and after a removal, so a file that could not be deleted then (still open in a
    download or a virus scanner) is tried again.
    """
    # The write lock: an upload moves its file into place while it holds it, so a file seen here
    # without a row is not one that is about to get its row.
    with kernel.uow() as uow:
        kept = {str(r[0]) for r in uow.session.execute(text("SELECT id FROM chat_files")).all()}
        rubbish = [
            path
            for path in kernel.home.attachments_dir.iterdir()
            if (_is_file_id(path.name) and path.name not in kept) or _is_stale_part(path)
        ]
    for path in rubbish:  # outside the lock: deleting a held file waits and retries
        remove_file(path)


def open_file(kernel: Kernel, thread_id: UUID, file_id: UUID) -> tuple[ChatFile, Path]:
    """Find a file of this chat and its bytes."""
    with kernel.uow(write=False) as uow:
        file = get_file(uow.session, thread_id, file_id)
    path = path_of(kernel.home, file.id)
    if not path.is_file():
        raise AppError(ErrorCode.NOT_FOUND, "the file is missing from the data folder")
    return file, path


def _named(raw: str) -> tuple[str, str]:
    """Return the name to show and the media type it stands for, or refuse the file."""
    base = PurePosixPath(raw.replace("\\", "/")).name
    name = "".join(c for c in base if unicodedata.category(c) not in UNSEEN).strip()
    suffix = PurePosixPath(name).suffix.lower()
    if len(name) > MAX_NAME_CHARS:
        raise AppError(ErrorCode.INVALID_INPUT, "that file name is too long")
    if suffix not in MEDIA_TYPES:
        raise AppError(
            ErrorCode.INVALID_INPUT,
            "only PDF, Word (.docx), text, Markdown, CSV and image files can be attached",
        )
    return name, MEDIA_TYPES[suffix]


def _check_chat(kernel: Kernel, thread_id: UUID, media_type: str) -> None:
    """Refuse a chat that is gone or trashed, and an image its model cannot read."""
    with kernel.uow(write=False) as uow:
        thread = store.get_thread(uow.session, thread_id, live_only=True)
        if not media_type.startswith("image/"):
            return
        spec = specs.find(kernel.home, thread.agent_id).spec
        found = None if spec is None else resolve_profile(uow.session, spec.profile)
    if found is None or not reads_images(found[0]):
        raise AppError(
            ErrorCode.INVALID_INPUT,
            "this chat's model cannot read images; change it, or its profile, in Settings",
        )


def _check_content(head: bytes, media_type: str) -> None:
    """Refuse a binary file that does not start the way its name promises."""
    signatures = _SIGNATURES.get(media_type)
    if signatures and not any(head[at : at + len(mark)] == mark for at, mark in signatures):
        raise AppError(ErrorCode.INVALID_INPUT, "the file's content does not match its name")


async def _receive(chunks: AsyncIterator[bytes], part: Path, media_type: str) -> int:
    """Write the body to `part`, counting what really arrives; return its size."""
    size = 0
    head = b""
    async with await anyio.open_file(part, "wb") as handle:
        async for chunk in chunks:
            size += len(chunk)
            if size > MAX_BYTES:
                raise AppError(ErrorCode.INVALID_INPUT, "the file is larger than 20 MB")
            if len(head) < _HEAD_BYTES:
                head += chunk[: _HEAD_BYTES - len(head)]
            await handle.write(chunk)
    if size == 0:
        raise AppError(ErrorCode.INVALID_INPUT, "the file is empty")
    _check_content(head, media_type)
    return size


def _keep(kernel: Kernel, file: ChatFile, part: Path) -> None:
    """Save the row and move the bytes into place, both or neither."""
    final = path_of(kernel.home, file.id)
    try:
        with kernel.uow() as uow:
            # The upload took a while: the chat may have been trashed or purged meanwhile.
            store.get_thread(uow.session, file.thread_id, live_only=True)
            uow.session.execute(
                text(
                    f"INSERT INTO chat_files ({_COLUMNS}) "
                    "VALUES (:id, :thread_id, :name, :media_type, :size_bytes, :pages, "
                    ":message_id, :created)"
                ),
                file.model_dump(mode="json"),
            )
            enqueue(uow.session, "chat.thread_changed", {"thread_id": str(file.thread_id)})
            replace_file(part, final)
    except BaseException:
        remove_file(final)
        raise
    kernel.bus.relay()


async def upload(
    kernel: Kernel, thread_id: UUID, raw_name: str, chunks: AsyncIterator[bytes]
) -> ChatFile:
    """Attach the streamed file to the chat.

    The bytes go to a part file first, so no database lock is held while they arrive.
    """
    name, media_type = _named(raw_name)
    await asyncio.to_thread(_check_chat, kernel, thread_id, media_type)
    file_id = new_id()
    part = kernel.home.attachments_dir / f".{file_id}.part"
    try:
        size = await _receive(chunks, part, media_type)
        file = ChatFile(
            id=file_id, thread_id=thread_id, name=name, media_type=media_type, size_bytes=size,
            pages=None, message_id=None, created=utc_now_iso(),
        )  # fmt: skip
        await asyncio.to_thread(_keep, kernel, file, part)
    finally:
        remove_file(part)  # already gone when the file was kept
    return file
