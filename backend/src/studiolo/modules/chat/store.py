"""Chat threads and messages in SQLite. Each call is one short transaction."""

from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID

from pydantic import TypeAdapter
from pydantic_ai.messages import ModelMessage, ModelMessagesTypeAdapter
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents.run_store import STALE_AFTER
from studiolo.contracts.approvals import ApprovalStatus
from studiolo.contracts.chat import DEFAULT_TITLE, ChatMessage, ChatSource, ThreadRecord
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso
from studiolo.kernel import Kernel, approvals
from studiolo.storage.outbox import enqueue
from studiolo.storage.sqlutil import execute_dml

TITLE_CHARS = 48
_THREAD_COLUMNS = "id, title, agent_id, tainted, created, updated, deleted_at"
_SOURCES = TypeAdapter(list[ChatSource])


def _thread(row: tuple[object, ...]) -> ThreadRecord:
    return ThreadRecord(
        id=UUID(str(row[0])), title=str(row[1]), agent_id=str(row[2]), tainted=bool(row[3]),
        created=str(row[4]), updated=str(row[5]),
        deleted_at=None if row[6] is None else str(row[6]),
    )  # fmt: skip


def list_threads(session: Session, *, deleted: bool) -> list[ThreadRecord]:
    """Live threads (or the deleted ones), most recently active first."""
    clause = "IS NOT NULL" if deleted else "IS NULL"
    rows = session.execute(
        text(
            f"SELECT {_THREAD_COLUMNS} FROM chat_threads WHERE deleted_at {clause} "
            "ORDER BY updated DESC, id LIMIT 200"
        )
    ).all()
    return [_thread(tuple(r)) for r in rows]


def get_thread(session: Session, thread_id: UUID, *, live_only: bool = False) -> ThreadRecord:
    """Fetch one thread; a deleted one counts as missing when `live_only`."""
    row = session.execute(
        text(f"SELECT {_THREAD_COLUMNS} FROM chat_threads WHERE id = :i"), {"i": str(thread_id)}
    ).first()
    if row is None or (live_only and row[6] is not None):
        raise AppError(ErrorCode.NOT_FOUND, "chat thread not found")
    return _thread(tuple(row))


def create_thread(session: Session, agent_id: str, title: str) -> ThreadRecord:
    """Insert an empty thread."""
    now = utc_now_iso()
    thread_id = new_id()
    session.execute(
        text(
            "INSERT INTO chat_threads (id, title, agent_id, tainted, history_json, created, "
            "updated) VALUES (:i, :t, :a, 0, '[]', :c, :c)"
        ),
        {"i": str(thread_id), "t": title, "a": agent_id, "c": now},
    )
    return get_thread(session, thread_id)


def rename_thread(session: Session, thread_id: UUID, title: str) -> ThreadRecord:
    """Change a live thread's title."""
    done = execute_dml(
        session,
        "UPDATE chat_threads SET title = :t WHERE id = :i AND deleted_at IS NULL",
        {"t": title.strip(), "i": str(thread_id)},
    )
    if done.rowcount != 1:
        raise AppError(ErrorCode.NOT_FOUND, "chat thread not found")
    return get_thread(session, thread_id)


def set_deleted(session: Session, thread_id: UUID, *, deleted: bool) -> ThreadRecord:
    """Move a thread to the trash, or bring it back."""
    done = execute_dml(
        session,
        "UPDATE chat_threads SET deleted_at = :d WHERE id = :i AND (deleted_at IS NULL) = :live",
        {"d": utc_now_iso() if deleted else None, "i": str(thread_id), "live": int(deleted)},
    )
    if done.rowcount != 1:
        raise AppError(ErrorCode.NOT_FOUND, "chat thread not found")
    return get_thread(session, thread_id)


def purge_thread(session: Session, thread_id: UUID) -> None:
    """Delete a trashed thread's row; its messages, questions and file rows go with it."""
    done = execute_dml(
        session,
        "DELETE FROM chat_threads WHERE id = :i AND deleted_at IS NOT NULL",
        {"i": str(thread_id)},
    )
    if done.rowcount != 1:
        raise AppError(ErrorCode.NOT_FOUND, "that chat is not in the trash")


def purge_run_log(session: Session, thread_id: UUID, actor: str) -> None:
    """Delete the chat's runs and their steps, which hold the chat's text.

    Refused while a run is going. What those runs asked to approve is denied if still waiting; the
    approval stays as a record of the decision, without the input or the result.
    """
    runs = session.execute(
        text(
            "SELECT id, status, started_at FROM runs "
            "WHERE subject = :t AND trigger IN ('chat', 'chat.summary')"
        ),
        {"t": str(thread_id)},
    ).all()
    cutoff = datetime.now(UTC) - STALE_AFTER
    if any(r[1] == "running" and datetime.fromisoformat(str(r[2])) > cutoff for r in runs):
        raise AppError(ErrorCode.CONFLICT, "this chat is still answering: try again after it")
    for run in runs:
        of_run = {"r": str(run[0])}
        waiting = session.execute(
            text("SELECT id FROM approvals WHERE run_id = :r AND status = 'pending'"), of_run
        ).all()
        for row in waiting:
            approvals.claim(
                session, UUID(str(row[0])), ApprovalStatus.DENIED, actor, "the chat was deleted"
            )
        session.execute(
            text("UPDATE approvals SET input_json = '{}', result_json = NULL WHERE run_id = :r"),
            of_run,
        )
        session.execute(text("DELETE FROM runs WHERE id = :r"), of_run)


def messages(session: Session, thread_id: UUID) -> list[ChatMessage]:
    """Every message of a thread, oldest first."""
    rows = session.execute(
        text(
            "SELECT id, seq, role, text, agent_id, run_id, sources_json, created "
            "FROM chat_messages WHERE thread_id = :t ORDER BY seq"
        ),
        {"t": str(thread_id)},
    ).all()
    return [
        ChatMessage.model_validate(
            {
                "id": r[0], "seq": r[1], "role": r[2], "text": r[3], "agent_id": r[4],
                "run_id": r[5], "sources": _SOURCES.validate_json(str(r[6])), "created": r[7],
            }
        )
        for r in rows
    ]  # fmt: skip


def thread_sources(session: Session, thread_id: UUID) -> list[ChatSource]:
    """Every note the thread has cited so far, with the numbers the owner already saw."""
    rows = session.execute(
        text("SELECT sources_json FROM chat_messages WHERE thread_id = :t ORDER BY seq"),
        {"t": str(thread_id)},
    ).all()
    seen: dict[int, ChatSource] = {}
    for row in rows:
        for source in _SOURCES.validate_json(str(row[0])):
            seen.setdefault(source.n, source)
    return [seen[n] for n in sorted(seen)]


def history(session: Session, thread_id: UUID) -> list[ModelMessage]:
    """Load the model-facing message history of a thread."""
    raw = session.execute(
        text("SELECT history_json FROM chat_threads WHERE id = :i"), {"i": str(thread_id)}
    ).scalar_one()
    return ModelMessagesTypeAdapter.validate_json(str(raw))


def saved_summary(session: Session, thread_id: UUID) -> tuple[str, int]:
    """Return the summary and the number of original model messages it represents."""
    value, length = session.execute(
        text("SELECT summary, summary_history_len FROM chat_threads WHERE id = :i"),
        {"i": str(thread_id)},
    ).one()
    return (str(value), int(length)) if value and length else ("", 0)


def save_summary(session: Session, thread_id: UUID, value: str, cut: int, prior: int) -> bool:
    """Advance the saved prefix if the thread is still live and the snapshot is current."""
    return bool(execute_dml(
        session,
        "UPDATE chat_threads SET summary = :s, summary_history_len = :c "
        "WHERE id = :i AND deleted_at IS NULL AND COALESCE(summary_history_len, 0) = :p",
        {"s": value, "c": cut, "i": str(thread_id), "p": prior},
    ).rowcount)  # fmt: skip


def _append_message(
    session: Session,
    thread_id: UUID,
    *,
    role: str,
    body: str,
    agent_id: str | None,
    run_id: UUID | None,
    sources: list[ChatSource] | None,
    new_history: list[ModelMessage] | None,
    set_agent: bool,
) -> UUID:
    now = utc_now_iso()
    message_id = new_id()
    seq = int(
        session.execute(
            text("SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE thread_id = :t"),
            {"t": str(thread_id)},
        ).scalar_one()
    )
    session.execute(
        text(
            "INSERT INTO chat_messages (id, thread_id, seq, role, text, agent_id, run_id, "
            "sources_json, created) VALUES (:i, :t, :s, :r, :x, :a, :u, :j, :c)"
        ),
        {"i": str(message_id), "t": str(thread_id), "s": seq, "r": role, "x": body,
         "a": agent_id, "u": None if run_id is None else str(run_id),
         "j": _SOURCES.dump_json(sources or []).decode(), "c": now},
    )  # fmt: skip
    session.execute(
        text("UPDATE chat_threads SET updated = :c WHERE id = :t"),
        {"c": now, "t": str(thread_id)},
    )
    if role == "user":
        sent = execute_dml(
            session,
            "UPDATE chat_files SET message_id = :i WHERE thread_id = :t AND message_id IS NULL",
            {"i": str(message_id), "t": str(thread_id)},
        )
        if sent.rowcount:
            enqueue(session, "chat.thread_changed", {"thread_id": str(thread_id)})
        # The first question names the thread, unless the owner already named it.
        session.execute(
            text("UPDATE chat_threads SET title = :n WHERE id = :t AND title = :d"),
            {"n": body.strip().replace("\n", " ")[:TITLE_CHARS] or DEFAULT_TITLE,
             "t": str(thread_id), "d": DEFAULT_TITLE},
        )  # fmt: skip
        if set_agent and agent_id is not None:
            session.execute(
                text("UPDATE chat_threads SET agent_id = :a WHERE id = :t"),
                {"a": agent_id, "t": str(thread_id)},
            )
    if new_history is not None:
        session.execute(
            text("UPDATE chat_threads SET history_json = :h WHERE id = :t"),
            {
                "h": ModelMessagesTypeAdapter.dump_json(new_history).decode(),
                "t": str(thread_id),
            },
        )
    return message_id


def add_message(
    kernel: Kernel,
    thread_id: UUID,
    *,
    role: str,
    body: str,
    agent_id: str | None = None,
    run_id: UUID | None = None,
    sources: list[ChatSource] | None = None,
    new_history: list[ModelMessage] | None = None,
    set_agent: bool = False,
    replay: str | None = None,
    also: Callable[[Session], None] | None = None,
) -> UUID:
    """Append a message (and optionally replace the model history) in one transaction.

    `replay` saves a held user message first in the same transaction. `also` runs in that same
    transaction, for what must be saved together with the message. A message of the owner takes
    the chat's files that no earlier message took. Returns its id.
    """
    with kernel.uow() as uow:
        session = uow.session
        if replay is not None:
            _append_message(
                session, thread_id, role="user", body=replay, agent_id=agent_id,
                run_id=None, sources=None, new_history=None, set_agent=True,
            )  # fmt: skip
        message_id = _append_message(
            session, thread_id, role=role, body=body, agent_id=agent_id, run_id=run_id,
            sources=sources, new_history=new_history, set_agent=set_agent,
        )  # fmt: skip
        if also is not None:
            also(session)
    kernel.bus.relay()
    return message_id


def mark_tainted(kernel: Kernel, thread_id: UUID) -> None:
    """Record that untrusted content entered this thread (sticky)."""
    with kernel.uow() as uow:
        uow.session.execute(
            text("UPDATE chat_threads SET tainted = 1 WHERE id = :t"), {"t": str(thread_id)}
        )
