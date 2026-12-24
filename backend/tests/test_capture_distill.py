"""Capture -> Distill -> review inbox -> accept -> search, with a scripted model (no real LLM)."""

import json
from pathlib import Path
from uuid import UUID

import pytest
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import FunctionModel
from sqlalchemy import text
from tests.lib_helpers import (
    ARTICLE_HTML,
    ARTICLE_TITLE,
    call,
    draft_then_done,
    local_site,
    scripted_model,
)

from studiolo.agents import distiller, run_store
from studiolo.agents.distiller import DistillSource, run_distill
from studiolo.contracts.capture import CaptureStatus
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.contracts.runs import RunStatus
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline
from studiolo.storage.frontmatter import parse

PAGES = {"/article": ("text/html", ARTICLE_HTML.encode())}


def _capture(kernel: Kernel, base: str, model: FunctionModel) -> CaptureStatus:
    pipeline = CapturePipeline(kernel, HttpFetcher(allow_private=True), lambda: model)
    queued = call(kernel, "capture.submit", {"url": f"{base}/article"})
    assert queued.status == "queued"
    return pipeline.process(queued.snapshot_id)


def test_fixture_url_to_searchable_vault_note(kernel: Kernel) -> None:
    with local_site(PAGES) as base:
        status = _capture(kernel, base, draft_then_done())
    assert status.status == "fetched" and status.untrusted and status.title == ARTICLE_TITLE
    assert status.run_id is not None and len(status.draft_ids) == 1

    # The draft waits in the inbox, tainted and pending; the vault is still empty.
    inbox = call(kernel, "library.review.list").items
    assert [i.id for i in inbox] == status.draft_ids
    draft = inbox[0]
    assert draft.tainted and draft.status == "pending" and draft.snapshot_id == status.snapshot_id
    assert draft.tags == ["tiếng việt", "learning"]
    assert list(kernel.vault.root.rglob("*.md")) == []
    assert call(kernel, "library.notes.list").total == 0

    accepted = call(kernel, "library.review.accept", {"id": str(draft.id)})
    note = accepted.note
    assert accepted.item.status == "accepted" and accepted.item.note_id == note.id
    files = list(kernel.vault.root.rglob("*.md"))
    assert [f.relative_to(kernel.vault.root).as_posix() for f in files] == [
        "notes/hoc-tieng-viet-o-sai-gon.md"
    ]
    meta, body = parse(files[0].read_text(encoding="utf-8"))
    assert meta["id"] == str(note.id) and meta["tainted"] is True and meta["status"] == "accepted"
    assert meta["snapshot_id"] == str(status.snapshot_id) and "Nghe nhiều" in body

    for query in ("tiếng việt", "tieng viet", "NGHE NHIEU"):
        hits = call(kernel, "search.query", {"q": query}, surface=Surface.AGENT)
        assert hits.mode == "keyword"
        assert [h.note_id for h in hits.hits] == [note.id], query
    detail = call(kernel, "library.notes.get", {"id": str(note.id)})
    assert detail.source.untrusted and detail.source.url.endswith("/article")
    assert [v.author for v in detail.history] == [f"agent:{draft.run_id}"]


def test_capture_source_returns_the_stored_page_text_to_humans_only(kernel: Kernel) -> None:
    with local_site(PAGES) as base:
        status = _capture(kernel, base, draft_then_done())
    source = call(kernel, "capture.source", {"snapshot_id": str(status.snapshot_id)})
    assert source.snapshot_id == status.snapshot_id
    assert source.url.endswith("/article") and source.final_url == source.url
    assert source.title == ARTICLE_TITLE and source.untrusted is True
    assert "Sài Gòn" in source.content and "<p>" not in source.content
    assert (
        call(
            kernel, "capture.source", {"snapshot_id": str(status.snapshot_id)}, surface=Surface.CLI
        ).content
        == source.content
    )
    for surface in (Surface.AGENT, Surface.MCP):
        with pytest.raises(AppError) as err:
            call(kernel, "capture.source", {"snapshot_id": str(status.snapshot_id)},
                 surface=surface)  # fmt: skip
        assert err.value.code is ErrorCode.SURFACE_NOT_EXPOSED
    queued = call(kernel, "capture.submit", {"url": f"{base}/article"})
    with pytest.raises(AppError) as missing:
        call(kernel, "capture.source", {"snapshot_id": str(queued.snapshot_id)})
    assert missing.value.code is ErrorCode.NOT_FOUND


def test_run_is_persisted_with_live_steps_and_tokens(kernel: Kernel) -> None:
    counts: list[int] = []

    def respond(_messages: list[ModelMessage], n: int) -> ModelResponse:
        with kernel.uow(write=False) as uow:  # what is on disk while the model is still working
            counts.append(
                int(uow.session.execute(text("SELECT COUNT(*) FROM run_steps")).scalar_one())
            )
        if n == 1:
            args = {"title": "Live", "body": "body text", "tags": []}
            return ModelResponse(parts=[ToolCallPart("library_draft", args)])
        return ModelResponse(parts=[TextPart("Done.")])

    with local_site(PAGES) as base:
        status = _capture(kernel, base, scripted_model(respond))
    assert status.run_id is not None
    run = run_store.get_run(kernel, status.run_id)
    assert run.status is RunStatus.SUCCEEDED and run.error is None
    assert [s.kind for s in run.step_log] == [
        "model_request", "tool_call", "tool_result", "model_request"
    ]  # fmt: skip
    assert run.steps == 4 and run.step_log[1].name == "library_draft"
    assert run.input_tokens > 0 and run.output_tokens > 0
    # Request 1 saw only its own step; request 2 already saw the tool call and result on disk.
    assert counts == [1, 4]
    assert [r.id for r in call(kernel, "runs.list").runs] == [run.id]


def test_agent_cannot_write_an_accepted_note_and_its_draft_is_tainted(kernel: Kernel) -> None:
    for name in ("library.notes.create", "library.review.accept", "library.notes.update"):
        with pytest.raises(AppError) as err:
            call(kernel, name, {"title": "x"}, surface=Surface.AGENT, tainted=True)
        assert err.value.code is ErrorCode.SURFACE_NOT_EXPOSED
    out = call(
        kernel, "library.draft", {"title": "Idea", "body": "text"},
        surface=Surface.AGENT, tainted=True, actor="agent:distiller",
    )  # fmt: skip
    with kernel.uow(write=False) as uow:
        assert uow.session.execute(text("SELECT COUNT(*) FROM notes")).scalar_one() == 0
        row = uow.session.execute(
            text("SELECT tainted, status FROM review_items WHERE id = :i"),
            {"i": str(out.review_id)},
        ).one()
    assert tuple(row) == (1, "pending") and list(kernel.vault.root.rglob("*.md")) == []
    # Accepting from tainted context is held by the approval gate, not executed.
    held = invoke(
        kernel, "library.review.accept", {"id": str(out.review_id)},
        CallerContext(surface=Surface.UI, tainted=True),
    )  # fmt: skip
    assert held.approval is not None and held.output is None
    assert list(kernel.vault.root.rglob("*.md")) == []
    call(kernel, "library.review.reject", {"id": str(out.review_id)})
    with pytest.raises(AppError) as twice:
        call(kernel, "library.review.accept", {"id": str(out.review_id)})
    assert twice.value.code is ErrorCode.CONFLICT
    assert list(kernel.vault.root.rglob("*.md")) == []


def test_looping_model_is_stopped_by_the_step_budget(kernel: Kernel) -> None:
    def loop(_messages: list[ModelMessage], n: int) -> ModelResponse:
        args = {"title": f"Again {n}", "body": "x", "tags": []}
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    model = scripted_model(loop)
    snapshot = _snapshot(kernel)
    outcome = run_distill(kernel, snapshot, model, "fast")
    assert outcome.status is RunStatus.FAILED
    assert outcome.error is not None and "budget" in outcome.error
    run = run_store.get_run(kernel, outcome.run_id)
    assert run.status is RunStatus.FAILED and "budget" in (run.error or "")
    # Bounded: one draft only (the tool refuses repeats) and no more requests than the budget.
    assert len(outcome.draft_ids) == 1
    assert (
        sum(1 for s in run.step_log if s.kind == "model_request") <= distiller.BUDGET.request_limit
    )  # type: ignore[operator]


def test_model_that_never_drafts_is_a_failed_run(kernel: Kernel) -> None:
    model = scripted_model(lambda _m, _n: ModelResponse(parts=[TextPart("no tool, sorry")]))
    outcome = run_distill(kernel, _snapshot(kernel), model, "fast")
    assert outcome.status is RunStatus.FAILED and "without saving a draft" in (outcome.error or "")
    assert call(kernel, "library.review.list").items == []


def test_missing_model_key_is_a_clear_failed_run(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    for var in ("STUDIOLO_FAST_PROVIDER", "STUDIOLO_FAST_MODEL"):
        monkeypatch.delenv(var, raising=False)
    with local_site(PAGES) as base:
        pipeline = CapturePipeline(kernel, HttpFetcher(allow_private=True))  # real profile lookup
        queued = call(kernel, "capture.submit", {"url": f"{base}/article"})
        status = pipeline.process(queued.snapshot_id)
    assert status.status == "failed" and status.failed_step == "waiting_for_model"
    assert status.draft_ids == []
    assert call(kernel, "capture.get", {"snapshot_id": str(status.snapshot_id)}).title  # kept
    assert status.run_id is not None
    run = run_store.get_run(kernel, status.run_id)
    assert run.status is RunStatus.FAILED and "model_unavailable" in (run.error or "")
    assert "Settings" in (run.error or "")  # the profile store is the default, as in the app


def test_failed_fetch_marks_the_capture_failed(kernel: Kernel) -> None:
    with local_site({}) as base:
        pipeline = CapturePipeline(kernel, HttpFetcher(allow_private=True), draft_then_done)
        queued = call(kernel, "capture.submit", {"url": f"{base}/missing"})
        status = pipeline.process(queued.snapshot_id)
        again = pipeline.process(queued.snapshot_id)  # claimed already: a no-op, not a second run
    assert status.status == "failed" and "404" in (status.error or "")
    assert again.status == "failed" and status.run_id is None


def test_capture_get_and_submit_validation(kernel: Kernel) -> None:
    for bad in (
        "file:///etc/passwd",
        "ftp://example.com/x",
        "http://user:pw@example.com/",
        "not a url",
    ):
        with pytest.raises(AppError) as err:
            call(kernel, "capture.submit", {"url": bad})
        assert err.value.code is ErrorCode.CAPTURE_REJECTED, bad
    with pytest.raises(AppError) as missing:
        call(kernel, "capture.get", {"snapshot_id": str(UUID(int=1))})
    assert missing.value.code is ErrorCode.NOT_FOUND


def test_distiller_saves_the_questions_it_writes(kernel: Kernel) -> None:
    questions = [
        "Tại sao nên nghe tiếng Việt mỗi ngày?",
        "Bài viết nhắc đến kỹ năng nào?",
    ]

    def respond(messages: list[ModelMessage], _n: int) -> ModelResponse:
        returned = any(
            isinstance(part, ToolReturnPart) for m in messages for part in getattr(m, "parts", [])
        )
        if returned:
            return ModelResponse(parts=[TextPart("Done.")])
        args = {
            "title": "Học tiếng Việt",
            "body": "## Summary\n\nMột bài viết ngắn.",
            "tags": ["learning"],
            "questions": questions,
        }
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    outcome = run_distill(kernel, _snapshot(kernel), scripted_model(respond), "fast")
    assert outcome.status is RunStatus.SUCCEEDED
    draft = call(kernel, "library.review.list").items[0]
    assert draft.questions == questions
    # Existing drafts and notes stay as they are: nothing asks a model for questions later.
    accepted = call(kernel, "library.review.accept", {"id": str(draft.id)})
    files = list(kernel.vault.root.rglob("*.md"))
    meta, _ = parse(files[0].read_text(encoding="utf-8"))
    assert meta["questions"] == questions
    due = [i for i in call(kernel, "library.recall.due").items if i.note_id == accepted.note.id]
    assert [i.questions for i in due] == [questions]


def test_accept_with_empty_questions_clears_the_stored_questions(kernel: Kernel) -> None:
    out = call(
        kernel,
        "library.draft",
        {"title": "Volumes", "body": "A short body.", "questions": ["What keeps a volume?"]},
        surface=Surface.AGENT,
        actor="agent:distiller",
    )
    draft = call(kernel, "library.review.list").items[0]
    assert draft.id == out.review_id and draft.questions == ["What keeps a volume?"]
    accepted = call(kernel, "library.review.accept", {"id": str(draft.id), "questions": []})
    assert accepted.item.questions == []
    files = list(kernel.vault.root.rglob("*.md"))
    meta, _ = parse(files[0].read_text(encoding="utf-8"))
    assert meta.get("questions") is None
    with kernel.uow(write=False) as uow:
        stored = uow.session.execute(
            text("SELECT questions_json FROM review_items WHERE id = :i"),
            {"i": str(draft.id)},
        ).scalar_one()
    assert stored is None


def test_distiller_tool_still_accepts_a_draft_without_questions(kernel: Kernel) -> None:
    outcome = run_distill(kernel, _snapshot(kernel), draft_then_done(), "fast")
    assert outcome.status is RunStatus.SUCCEEDED
    draft = call(kernel, "library.review.list").items[0]
    assert draft.questions == []


def test_distiller_claims_are_verified_only_by_exact_stored_quote(kernel: Kernel) -> None:
    from studiolo.contracts.ids import new_id
    from studiolo.modules.capture import snapshots

    content = "Checkpoints copy pages.\r\nReaders keep working.\nNo writer blocks."
    with kernel.uow() as uow:
        snapshot_id = snapshots.create_queued(uow.session, "https://example.org/page")
        snapshots.claim(uow.session, snapshot_id)
        snapshots.mark_fetched(
            uow.session, snapshot_id, final_url="https://example.org/page", title="T",
            attribution=None, content=content,
        )  # fmt: skip
    claims = [
        {
            "text": "Checkpoints copy pages",
            "quote": "Checkpoints copy pages.\nReaders keep working.",
        },
        {"text": "Readers keep working", "quote": "readers keep working"},
        {"text": "Writers never block", "quote": "Writers never block"},
        {"text": "No quote given", "quote": ""},
        {"text": "No quote at all"},
        {"text": "Spaced quote", "quote": " Checkpoints copy pages."},
        {"text": "Windows line endings", "quote": "Readers keep working.\r\nNo writer blocks."},
    ]

    def respond(messages: list[ModelMessage], _n: int) -> ModelResponse:
        returned = any(
            isinstance(part, ToolReturnPart) for m in messages for part in getattr(m, "parts", [])
        )
        if returned:
            return ModelResponse(parts=[TextPart("Done.")])
        args = {
            "title": "Checkpoints",
            "body": "## Summary\n\nA page.",
            "tags": ["db"],
            "claims": claims,
        }
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    source = DistillSource(snapshot_id, "https://example.org/page", "T", content)
    outcome = run_distill(kernel, source, scripted_model(respond), "fast")
    assert outcome.status is RunStatus.SUCCEEDED and new_id() != snapshot_id
    draft = call(kernel, "library.review.list").items[0]
    assert [c.verified for c in draft.claims] == [True, False, False, False, False, False, True]
    assert draft.claims[0].quote == "Checkpoints copy pages.\nReaders keep working."
    assert draft.claims[3].quote is None and draft.claims[4].quote is None
    assert draft.claims[5].quote == " Checkpoints copy pages."
    with kernel.uow(write=False) as uow:
        stored = uow.session.execute(
            text("SELECT claims_json FROM review_items WHERE id = :i"), {"i": str(draft.id)}
        ).scalar_one()
    rows = json.loads(stored)
    assert [r["verified"] for r in rows] == [True, False, False, False, False, False, True]
    assert all(set(r) == {"text", "quote", "verified"} for r in rows)


def test_claims_reject_confidence_and_model_verification_fields(kernel: Kernel) -> None:
    for extra in ({"confidence": 0.92}, {"verified": True}):
        with pytest.raises(AppError) as err:
            call(
                kernel, "library.draft",
                {
                    "title": "T", "body": "b",
                    "claims": [{"text": "A claim", "quote": "q", **extra}],
                },
                surface=Surface.AGENT,
            )  # fmt: skip
        assert err.value.code is ErrorCode.INVALID_INPUT
    with pytest.raises(AppError) as err:
        call(
            kernel, "library.draft",
            {"title": "T", "body": "b", "confidence": 0.8},
            surface=Surface.AGENT,
        )  # fmt: skip
    assert err.value.code is ErrorCode.INVALID_INPUT
    assert call(kernel, "library.review.list").items == []


def test_claims_without_a_stored_source_are_flagged(kernel: Kernel) -> None:
    from studiolo.modules.capture import snapshots

    with kernel.uow() as uow:
        queued = snapshots.create_queued(uow.session, "https://example.org/empty")
    context = CallerContext(
        surface=Surface.AGENT, actor="agent:distiller", tainted=True, snapshot_id=queued,
    )  # fmt: skip
    result = invoke(
        kernel, "library.draft",
        {
            "title": "T", "body": "b",
            "claims": [{"text": "A claim", "quote": "Some quote"}],
        },
        context,
    )  # fmt: skip
    assert result.output is not None and result.approval is None
    draft = call(kernel, "library.review.list").items[0]
    assert [(c.quote, c.verified) for c in draft.claims] == [("Some quote", False)]

    bare = call(
        kernel, "library.draft",
        {
            "title": "T2", "body": "b",
            "claims": [{"text": "No source claim", "quote": "Some quote"}],
        },
        surface=Surface.AGENT,
    )  # fmt: skip
    assert bare.review_id != draft.id
    second = next(i for i in call(kernel, "library.review.list").items if i.id == bare.review_id)
    assert second.snapshot_id is None and second.source_url is None
    assert [c.verified for c in second.claims] == [False]


def test_draft_without_claims_reads_as_an_empty_list(kernel: Kernel) -> None:
    out = call(
        kernel, "library.draft", {"title": "Plain", "body": "b"}, surface=Surface.AGENT
    )  # fmt: skip
    draft = next(i for i in call(kernel, "library.review.list").items if i.id == out.review_id)
    assert draft.claims == []
    with kernel.uow(write=False) as uow:
        stored = uow.session.execute(
            text("SELECT claims_json FROM review_items WHERE id = :i"), {"i": str(draft.id)}
        ).scalar_one()
    assert stored is None


def test_prompt_restates_body_language_after_untrusted_source() -> None:
    assert "Links" in distiller.INSTRUCTIONS
    assert "copied exactly" in distiller.INSTRUCTIONS
    assert "language of the page body text" in distiller.INSTRUCTIONS
    assert "1-3 short recall questions" in distiller.INSTRUCTIONS
    assert "including the title and questions" in distiller.INSTRUCTIONS
    assert "claims:" in distiller.INSTRUCTIONS
    assert "verbatim from the page text" in distiller.INSTRUCTIONS
    assert "confidence score" in distiller.INSTRUCTIONS
    prompt = distiller.build_prompt(
        DistillSource(
            UUID(int=1),
            "https://es.example.com/en/article",
            "Un título en español",
            "This page body is written in plain English.",
        )
    )
    closing = prompt.index("</untrusted_source>")
    tail = prompt[closing:]
    assert "language of the page body text" in tail
    assert "URL" in tail and "site name" in tail and "missing title" in tail
    assert "English" in tail and "Spanish" not in tail
    vietnamese = distiller.build_prompt(
        DistillSource(
            UUID(int=3),
            "https://en.example.com/es/article",
            "English title",
            "Việt Nam là một quốc gia ở Đông Nam Á với thủ đô là Hà Nội.",
        )
    )
    assert "Vietnamese" in vietnamese[vietnamese.index("</untrusted_source>") :]


def test_body_language_needs_a_clear_share_not_just_diacritics() -> None:
    cases = [
        (
            "Le texte de cette page est écrit en français dans un hôtel et il ne contient "
            "pas de mots anglais.",
            "French",
        ),
        (
            "O texto desta página está escrito em português e não contém palavras em inglês, "
            "você também pode ler.",
            "Portuguese",
        ),
        (
            "Aceasta este o pagină scrisă în limba română și nu conține cuvinte englezești deloc.",
            None,
        ),
        (
            "Dit is een tekst in het Nederlands waarin de woorden in een zin staan.",
            None,
        ),
        (
            "This English page mentions the Vietnamese cities of Đà Nẵng and Hà Nội in a "
            "short note.",
            "English",
        ),
    ]
    for sample, expected in cases:
        assert distiller._body_language(sample) == expected, sample
        prompt = distiller.build_prompt(
            DistillSource(UUID(int=9), "https://en.example.com/fr/page", None, sample)
        )
        tail = prompt[prompt.index("</untrusted_source>") :]
        if expected is None:
            assert "is written in " not in tail, sample
        else:
            assert f"is written in {expected}" in tail, sample
            for name in ("Vietnamese", "French", "Portuguese", "Spanish", "German", "Italian"):
                if name != expected:
                    assert f"is written in {name}" not in tail, (sample, name)


def test_draft_keeps_only_links_found_in_the_captured_source(kernel: Kernel) -> None:
    real = "https://example.org/real"
    invented = "https://invented.example/made-up"
    longer = "https://example.org/long/more"
    parenthesised = "https://example.org/a_(b)"

    def respond(messages: list[ModelMessage], _n: int) -> ModelResponse:
        returned = any(
            isinstance(part, ToolReturnPart) for m in messages for part in getattr(m, "parts", [])
        )
        if returned:
            return ModelResponse(parts=[TextPart("Done.")])
        body = (
            "## Summary\n\nA page.\n\n## Links\n\n"
            f"- [real link]({real})\n"
            f"- [long link]({longer})\n"
            f"- [paren link]({parenthesised})\n"
            f"- [allowed ref][ok]\n"
            "- [encoded real](https&#58;//example.org/real)\n"
            f"- [invented link]({invented})\n"
            "- <https://invented.example/angle>\n"
            "- https://invented.example/bare.\n"
            f"- bare {real} stays\n"
            "- [prefix](https://example.org/long)\n"
            "- [host](https://example.org)\n"
            "- [embedded](https://example.org/lon)\n"
            "- [paren prefix](https://example.org/a_)\n"
            "- [entity](https&#58;//evil.example/path)\n"
            "- [slash](https\\://evil.example/path)\n"
            "- [ref][r]\n"
            "- www.evil.example/autolink\n"
            "- bare https&#58;//evil.example/encoded.\n"
            '- <a href="https&#58;//evil.example/html">html</a>\n'
            "- ![tracker](https&#58;//evil.example/img.png)\n"
            f"\n[ok]: {real}\n"
            "[r]: https&#58;//evil.example/ref\n"
        )
        args = {"title": "A page", "body": body, "tags": ["web"]}
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    from studiolo.modules.capture import snapshots

    text = (
        f"Some readable text with [real link]({real}) and [long]({longer}) inside it, "
        f"plus {parenthesised} as a bare link."
    )
    with kernel.uow() as uow:
        snapshot_id = snapshots.create_queued(uow.session, "https://example.org/page")
        snapshots.claim(uow.session, snapshot_id)
        snapshots.mark_fetched(
            uow.session,
            snapshot_id,
            final_url="https://example.org/page",
            title=None,
            attribution=None,
            content=text,
        )
    source = DistillSource(snapshot_id, "https://example.org/page", None, text)
    outcome = run_distill(kernel, source, scripted_model(respond), "fast")
    assert outcome.status is RunStatus.SUCCEEDED
    draft = call(kernel, "library.review.list").items[0]
    assert f"[real link]({real})" in draft.body
    assert f"[long link]({longer})" in draft.body
    assert f"[paren link]({parenthesised})" in draft.body
    assert f"[allowed ref]({real})" in draft.body
    assert f"[encoded real]({real})" in draft.body
    assert "invented link" in draft.body and "[invented link]" not in draft.body
    for kept_text in ("entity", "slash", "ref", "html", "tracker"):
        assert kept_text in draft.body
    assert "invented.example" not in draft.body
    assert "evil.example" not in draft.body
    assert "</a>" not in draft.body and "<a " not in draft.body
    for stripped in ("[prefix](", "[host](", "[embedded](", "[paren prefix]("):
        assert stripped not in draft.body
    assert f"bare {real} stays" in draft.body
    assert draft.tainted is True


def _snapshot(kernel: Kernel) -> DistillSource:
    from studiolo.contracts.ids import new_id
    from studiolo.modules.capture import snapshots

    with kernel.uow() as uow:
        snapshot_id = snapshots.create_queued(uow.session, "http://example.test/a")
        snapshots.claim(uow.session, snapshot_id)
        snapshots.mark_fetched(
            uow.session, snapshot_id, final_url="http://example.test/a", title="T",
            attribution=None, content="Some readable page text. " * 5,
        )  # fmt: skip
    assert new_id() != snapshot_id
    return DistillSource(snapshot_id, "http://example.test/a", "T", "Some readable page text.")


def test_vault_dir_is_untouched_by_captures(kernel: Kernel, isolated_home: Path) -> None:
    with local_site(PAGES) as base:
        _capture(kernel, base, draft_then_done())
    assert not list((isolated_home / "vault").rglob("*.md"))
