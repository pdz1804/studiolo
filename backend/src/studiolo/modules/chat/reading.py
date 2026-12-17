"""`files.read`: the assistant opens pages of a document attached to the chat it is answering.

The chat comes from the run, never from the tool's input, so another chat's file id is not found.
What a file says is outside content: the output is marked tainted whatever it holds.
"""

import json
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.chat import FilePage, FileReadInput, FileReadOutput
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.kernel import ActionContext, Kernel
from studiolo.modules.chat import files, store
from studiolo.storage.document_text import DocumentReadError, read_pages
from studiolo.storage.outbox import enqueue

# Pages given when no last page is named, and the most one call gives.
FEW_PAGES = 5
MOST_PAGES = 10
# Of page text as JSON, under what a tool result may hold before it is cut.
ROOM = 9_000


def _chat_of(session: Session, ctx: ActionContext) -> UUID:
    """Return the id of the chat this run is answering."""
    found = session.execute(
        text("SELECT subject FROM runs WHERE id = :r AND trigger = 'chat'"),
        {"r": str(ctx.caller.run_id)},
    ).scalar_one_or_none()
    if found is None:
        raise AppError(ErrorCode.NOT_FOUND, "there is no chat here, so there are no files")
    return UUID(str(found))


def _cost(value: str) -> int:
    return len(json.dumps(value, ensure_ascii=False))


def _window(name: str, texts: list[str], data: FileReadInput) -> FileReadOutput:
    """Cut the wanted pages out, as many as fit; say where to go on."""
    count = len(texts)
    out = FileReadOutput(name=name, page_count=count)
    if data.first_page > count:
        out.note = f"the file has {count} pages"
        return out
    last = data.first_page + FEW_PAGES - 1 if data.last_page is None else data.last_page
    last = max(data.first_page, min(last, data.first_page + MOST_PAGES - 1, count))
    room = ROOM
    for number in range(data.first_page, last + 1):
        start = data.start_char if number == data.first_page else 0
        body = texts[number - 1][start:]
        if _cost(body) > room:
            if out.pages:
                out.next_page = number
                return out
            fits = room
            while _cost(body[:fits]) > room:
                fits = fits * 9 // 10
            out.pages.append(FilePage(page=number, text=body[:fits]))
            out.next_page, out.next_char = number, start + fits
            return out
        room -= _cost(body)
        out.pages.append(FilePage(page=number, text=body))
    if last < count:
        out.next_page = last + 1
    if not any(p.text for p in out.pages):
        out.note = "these pages hold no text; they may be scanned pictures"
    return out


def _note_pages(kernel: Kernel, thread_id: str, file_id: str, pages: int) -> None:
    with kernel.uow() as uow:
        uow.session.execute(
            text("UPDATE chat_files SET pages = :n WHERE id = :f"), {"n": pages, "f": file_id}
        )
        enqueue(uow.session, "chat.thread_changed", {"thread_id": thread_id})


def read(ctx: ActionContext, data: FileReadInput) -> FileReadOutput:
    """Return the wanted pages of one file of this run's chat.

    A file that cannot be read is an answer with a note, not an error: asking again with other
    input would not help, and the model should tell the owner.
    """
    chat = store.get_thread(ctx.session, _chat_of(ctx.session, ctx), live_only=True)
    file = files.get_file(ctx.session, chat.id, data.file_id)
    if file.media_type.startswith("image/"):
        return FileReadOutput(
            name=file.name,
            note="this is a picture: it comes with the message when the model can read images",
        )
    path = files.path_of(ctx.kernel.home, file.id)
    # Reading can take a minute: hold no database connection meanwhile.
    ctx.session.commit()
    try:
        texts = read_pages(path.read_bytes(), file.name)
    except FileNotFoundError as exc:
        raise AppError(ErrorCode.NOT_FOUND, "the file is missing from the data folder") from exc
    except DocumentReadError as exc:
        return FileReadOutput(name=file.name, note=f"not read: {exc.message}")
    if file.pages != len(texts):
        kernel, ids = ctx.kernel, (str(chat.id), str(file.id))
        ctx.uow.after_commit(lambda: _note_pages(kernel, *ids, len(texts)))
    return _window(file.name, texts, data)
