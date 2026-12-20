"""Questions the assistant asked in a chat thread.

A question is saved when it is asked and settled when the run that used the answer has been
saved. Each function works inside the caller's transaction.
"""

from uuid import UUID

from pydantic import TypeAdapter
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.budget import BUDGET_OPTIONS, BUDGET_QUESTION
from studiolo.contracts.chat import ChatQuestion, QuestionAnswer, QuestionStyle
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id, utc_now_iso

_COLUMNS = (
    "id, run_id, call_id, question, style, options_json, answer_json, created, answered_at, "
    "kind, pending_text"
)
_OPTIONS = TypeAdapter(list[str])


def _question(row: tuple[object, ...]) -> ChatQuestion:
    answer = None if row[6] is None else QuestionAnswer.model_validate_json(str(row[6]))
    return ChatQuestion(
        id=UUID(str(row[0])), run_id=UUID(str(row[1])), call_id=str(row[2]),
        question=str(row[3]), style=str(row[4]),  # type: ignore[arg-type]  # a QuestionStyle
        options=_OPTIONS.validate_json(str(row[5])), answer=answer, created=str(row[7]),
        answered_at=None if row[8] is None else str(row[8]),
        kind=str(row[9]),  # type: ignore[arg-type]  # a QuestionKind
        pending_text=None if row[10] is None else str(row[10]),
    )  # fmt: skip


def for_thread(session: Session, thread_id: UUID) -> list[ChatQuestion]:
    """Every question of a thread, oldest first."""
    rows = session.execute(
        text(f"SELECT {_COLUMNS} FROM chat_questions WHERE thread_id = :t ORDER BY created, id"),
        {"t": str(thread_id)},
    ).all()
    return [_question(tuple(r)) for r in rows]


def pending(session: Session, thread_id: UUID) -> ChatQuestion | None:
    """Return the question waiting for the owner, if any (a thread has at most one)."""
    row = session.execute(
        text(
            f"SELECT {_COLUMNS} FROM chat_questions WHERE thread_id = :t AND answered_at IS NULL "
            "ORDER BY created DESC, id LIMIT 1"
        ),
        {"t": str(thread_id)},
    ).first()
    return None if row is None else _question(tuple(row))


def add(
    session: Session,
    thread_id: UUID,
    run_id: UUID,
    call_id: str,
    question: str,
    style: QuestionStyle,
    options: list[str],
) -> None:
    """Save a question the assistant just asked."""
    session.execute(
        text(
            "INSERT INTO chat_questions (id, thread_id, run_id, call_id, question, style, "
            "options_json, created) VALUES (:i, :t, :r, :c, :q, :s, :o, :n)"
        ),
        {"i": str(new_id()), "t": str(thread_id), "r": str(run_id), "c": call_id, "q": question,
         "s": style, "o": _OPTIONS.dump_json(options).decode(), "n": utc_now_iso()},
    )  # fmt: skip


def add_budget(session: Session, thread_id: UUID, pending_text: str) -> ChatQuestion:
    """Save the budget question that holds one refused message until the owner answers."""
    question_id = new_id()
    run_id = new_id()
    now = utc_now_iso()
    options = _OPTIONS.dump_json(BUDGET_OPTIONS).decode()
    session.execute(
        text(
            "INSERT INTO chat_questions (id, thread_id, run_id, call_id, question, style, "
            "options_json, created, kind, pending_text) "
            "VALUES (:i, :t, :r, '', :q, 'buttons', :o, :n, 'budget', :p)"
        ),
        {"i": str(question_id), "t": str(thread_id), "r": str(run_id), "q": BUDGET_QUESTION,
         "o": options, "n": now, "p": pending_text},
    )  # fmt: skip
    return ChatQuestion(
        id=question_id, run_id=run_id, call_id="", question=BUDGET_QUESTION, style="buttons",
        options=list(BUDGET_OPTIONS), kind="budget", pending_text=pending_text, answer=None,
        created=now, answered_at=None,
    )  # fmt: skip


def check_budget_answer(question: ChatQuestion, answer: QuestionAnswer) -> str:
    """Refuse anything but one of the budget question's own buttons; return the choice."""
    if (
        answer.you_decide
        or answer.text.strip()
        or len(answer.choices) != 1
        or answer.choices[0] not in question.options
    ):
        raise AppError(ErrorCode.INVALID_INPUT, "choose one of the options")
    return answer.choices[0]


def settle(session: Session, question_id: UUID, answer: QuestionAnswer) -> None:
    """Record the answer once the run that used it has been saved."""
    done = session.execute(
        text(
            "UPDATE chat_questions SET answer_json = :a, answered_at = :n "
            "WHERE id = :i AND answered_at IS NULL"
        ),
        {"a": answer.model_dump_json(), "n": utc_now_iso(), "i": str(question_id)},
    )
    if done.rowcount != 1:  # type: ignore[attr-defined]
        raise AppError(ErrorCode.CONFLICT, "that question was already answered")


def check_answer(question: ChatQuestion, answer: QuestionAnswer) -> None:
    """Refuse an answer the question did not allow: an unknown option, or nothing at all."""
    text_given = bool(answer.text.strip())
    unknown = [c for c in answer.choices if c not in question.options]
    if unknown:
        raise AppError(ErrorCode.INVALID_INPUT, "that is not one of the options")
    if question.style == "buttons" and len(answer.choices) > 1:
        raise AppError(ErrorCode.INVALID_INPUT, "pick one option, or write your own answer")
    if question.style == "text" and answer.choices:
        raise AppError(ErrorCode.INVALID_INPUT, "this question takes a written answer")
    if not (answer.choices or text_given or answer.you_decide):
        raise AppError(ErrorCode.INVALID_INPUT, "answer the question first")
