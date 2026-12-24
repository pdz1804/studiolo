"""Review inbox: agents propose drafts, the owner accepts (vault write) or rejects them.

`library.draft` is the only way an agent adds to the Library, and it never touches the vault: it
inserts one pending row. Accepting is a UI/CLI-only action; a tainted caller is held by the
approval gate like any other write, so content an agent read cannot accept itself.
"""

import json
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import iso_utc, new_id
from studiolo.contracts.library import (
    DraftClaim,
    DraftInput,
    DraftOutput,
    IdInput,
    ReviewAcceptInput,
    ReviewAcceptOutput,
    ReviewClaim,
    ReviewItem,
    ReviewListInput,
    ReviewListOutput,
    ReviewStatus,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.library import store
from studiolo.storage.note_props import normalize_questions, normalize_tags, writer_of

HUMAN = frozenset({Surface.UI, Surface.CLI})
_COLUMNS = (
    "id, status, title, body, tags_json, source_url, snapshot_id, run_id, author, tainted, "
    "created, decided_at, note_id, questions_json, claims_json"
)


def _normalise_line_endings(value: str) -> str:
    return value.replace("\r\n", "\n").replace("\r", "\n")


def verify_claims(claims: list[DraftClaim], source_text: str | None) -> list[ReviewClaim]:
    """Mark a claim verified only when its exact quote occurs in the stored source text."""
    source = None if source_text is None else _normalise_line_endings(source_text)
    checked: list[ReviewClaim] = []
    for claim in claims:
        quote = claim.quote if claim.quote and claim.quote.strip() else None
        verified = bool(
            quote is not None and source is not None and _normalise_line_endings(quote) in source
        )
        checked.append(ReviewClaim(text=claim.text, quote=quote, verified=verified))
    return checked


def _item(row: tuple[object, ...]) -> ReviewItem:
    def uid(value: object) -> UUID | None:
        return None if value is None else UUID(str(value))

    return ReviewItem(
        id=UUID(str(row[0])), status=ReviewStatus(str(row[1])), title=str(row[2]),
        body=str(row[3]), tags=json.loads(str(row[4])),
        source_url=None if row[5] is None else str(row[5]), snapshot_id=uid(row[6]),
        run_id=uid(row[7]), author=str(row[8]), tainted=bool(row[9]),
        writer=writer_of(str(row[8])), created=str(row[10]),
        decided_at=None if row[11] is None else str(row[11]), note_id=uid(row[12]),
        questions=[] if row[13] is None else json.loads(str(row[13])),
        claims=[] if row[14] is None else json.loads(str(row[14])),
    )  # fmt: skip


def get_item(session: Session, item_id: UUID) -> ReviewItem:
    """Load one review item, or NOT_FOUND."""
    row = session.execute(
        text(f"SELECT {_COLUMNS} FROM review_items WHERE id = :i"), {"i": str(item_id)}
    ).first()
    if row is None:
        raise AppError(ErrorCode.NOT_FOUND, "review item not found")
    return _item(tuple(row))


def _pending(session: Session, item_id: UUID) -> ReviewItem:
    item = get_item(session, item_id)
    if item.status is not ReviewStatus.PENDING:
        raise AppError(ErrorCode.CONFLICT, f"this draft was already {item.status.value}")
    return item


def register(registry: ActionRegistry) -> None:
    """Register the review actions and the agent-facing `library.draft`."""

    @registry.action(
        name="library.draft", input=DraftInput, output=DraftOutput,
        permission=Permission.WRITE, surfaces=frozenset({Surface.AGENT, Surface.MCP}), gated=False,
    )  # fmt: skip
    def draft(ctx: ActionContext, data: DraftInput) -> DraftOutput:
        """Propose a note for review. Nothing is written to the vault until the owner accepts."""
        run_id, snapshot_id = ctx.caller.run_id, ctx.caller.snapshot_id
        # Where a draft comes from is decided by the invoking run, never by what the model typed.
        for label, claimed, actual in (
            ("run_id", data.run_id, run_id),
            ("snapshot_id", data.snapshot_id, snapshot_id),
        ):
            if claimed is not None and claimed != actual:
                raise AppError(ErrorCode.INVALID_INPUT, f"{label} does not match this run")
        source_url = data.source_url
        source_text: str | None = None
        if snapshot_id is not None:
            row = ctx.session.execute(
                text(
                    "SELECT COALESCE(final_url, url), content FROM source_snapshots WHERE id = :i"
                ),
                {"i": str(snapshot_id)},
            ).first()
            if row is None:
                raise AppError(ErrorCode.INVALID_INPUT, "snapshot_id does not exist")
            source_url = str(row[0])
            source_text = None if row[1] is None else str(row[1])
        claims = None if not data.claims else verify_claims(data.claims, source_text)
        review_id = new_id()
        author = f"agent:{run_id}" if run_id else ctx.caller.actor
        ctx.session.execute(
            text(f"INSERT INTO review_items ({_COLUMNS}) VALUES (:i, 'pending', :t, :b, :g, :u, "
                 ":s, :r, :a, :x, :c, NULL, NULL, :q, :cl)"),
            {
                "i": str(review_id), "t": data.title.strip(), "b": data.body,
                "g": json.dumps(normalize_tags(data.tags), ensure_ascii=False),
                "q": None if data.questions is None
                else json.dumps(normalize_questions(data.questions), ensure_ascii=False),
                "u": source_url,
                "s": None if snapshot_id is None else str(snapshot_id),
                "r": None if run_id is None else str(run_id), "a": author,
                # The invoke path says whether untrusted content influenced this call.
                "x": int(ctx.caller.tainted or ctx.caller.outside_principal),
                "c": iso_utc(ctx.kernel.clock()),
                "cl": None if claims is None else json.dumps(
                    [claim.model_dump() for claim in claims], ensure_ascii=False
                ),
            },
        )  # fmt: skip
        ctx.emit("review.drafted", {"id": str(review_id), "title": data.title.strip()})
        return DraftOutput(review_id=review_id)

    @registry.action(
        name="library.review.list", input=ReviewListInput, output=ReviewListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def review_list(ctx: ActionContext, data: ReviewListInput) -> ReviewListOutput:
        """List review items (pending by default), newest first."""
        rows = ctx.session.execute(
            text(f"SELECT {_COLUMNS} FROM review_items WHERE status = :s "
                 "ORDER BY created DESC, id LIMIT :n"),
            {"s": data.status.value, "n": data.limit},
        ).all()  # fmt: skip
        total = ctx.session.execute(
            text("SELECT COUNT(*) FROM review_items WHERE status = :s"),
            {"s": data.status.value},
        ).scalar_one()
        return ReviewListOutput(items=[_item(tuple(r)) for r in rows], total=int(total))

    @registry.action(
        name="library.review.accept", input=ReviewAcceptInput, output=ReviewAcceptOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def review_accept(ctx: ActionContext, data: ReviewAcceptInput) -> ReviewAcceptOutput:
        """Accept a draft (optionally edited): the write service puts the note in the vault."""
        item = _pending(ctx.session, data.id)
        questions = normalize_questions(
            item.questions if data.questions is None else data.questions
        )
        rec = store.write_note(
            ctx,
            title=(data.title or item.title).strip(),
            body=item.body if data.body is None else data.body,
            tags=item.tags if data.tags is None else data.tags,
            questions=questions,
            author=item.author, collection_id=data.collection_id,
            # The note stays flagged: it was shaped by untrusted content, whatever the owner edited.
            tainted=item.tainted,
            extra={
                "author": item.author, "source_url": item.source_url,
                "snapshot_id": None if item.snapshot_id is None else str(item.snapshot_id),
            },
        )  # fmt: skip
        now = iso_utc(ctx.kernel.clock())
        ctx.session.execute(
            text("UPDATE review_items SET status = 'accepted', decided_at = :d, note_id = :n, "
                 "questions_json = :q WHERE id = :i"),
            {
                "d": now, "n": str(rec.id), "i": str(item.id),
                "q": json.dumps(questions, ensure_ascii=False) if questions else None,
            },
        )  # fmt: skip
        ctx.emit("review.accepted", {"id": str(item.id), "note_id": str(rec.id)})
        return ReviewAcceptOutput(
            item=get_item(ctx.session, item.id), note=store.summary(ctx.session, rec.id)
        )

    @registry.action(
        name="library.review.reject", input=IdInput, output=ReviewItem,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def review_reject(ctx: ActionContext, data: IdInput) -> ReviewItem:
        """Reject a draft; it stays on record but never reaches the vault."""
        item = _pending(ctx.session, data.id)
        ctx.session.execute(
            text("UPDATE review_items SET status = 'rejected', decided_at = :d WHERE id = :i"),
            {"d": iso_utc(ctx.kernel.clock()), "i": str(item.id)},
        )
        ctx.emit("review.rejected", {"id": str(item.id)})
        return get_item(ctx.session, item.id)
