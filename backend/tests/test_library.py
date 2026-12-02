"""Library actions: notes CRUD, trash/restore, collections, tags, search, history."""

import pytest
from sqlalchemy import text
from tests.lib_helpers import call

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import Kernel
from studiolo.storage.frontmatter import parse


def _note(kernel: Kernel, title: str = "Học tiếng Việt", body: str = "Đường đến trường.", **kw):
    return call(kernel, "library.notes.create", {"title": title, "body": body, **kw})


def test_create_get_update_and_history(kernel: Kernel) -> None:
    note = _note(kernel, tags=["Study", "#vi", "study"])
    assert note.tags == ["study", "vi"] and note.author == "user" and note.history[0].version == 1
    meta, _ = parse((kernel.vault.root / note.path).read_text(encoding="utf-8"))
    assert meta["id"] == str(note.id) and meta["tags"] == ["study", "vi"]

    updated = call(
        kernel, "library.notes.update",
        {"id": str(note.id), "expected_hash": note.content_hash, "body": "Mới", "tags": ["x"]},
    )  # fmt: skip
    assert updated.body == "Mới" and updated.title == note.title and updated.tags == ["x"]
    assert [v.version for v in updated.history] == [
        2,
        1,
    ] and updated.content_hash != note.content_hash
    assert updated.id == note.id and updated.path == note.path

    with pytest.raises(AppError) as stale:  # the first hash is no longer current
        call(
            kernel, "library.notes.update",
            {"id": str(note.id), "expected_hash": note.content_hash, "body": "lost update"},
        )  # fmt: skip
    assert stale.value.code is ErrorCode.CONFLICT
    assert call(kernel, "library.notes.get", {"id": str(note.id)}).body == "Mới"
    with kernel.uow(write=False) as uow:  # history rows can never be rewritten
        with pytest.raises(Exception, match="append-only"):
            uow.session.execute(text("UPDATE note_versions SET body = 'x'"))


def test_delete_restore_keeps_the_same_id_and_duplicate_gets_a_new_one(kernel: Kernel) -> None:
    note = _note(kernel, tags=["keep"])
    copy = call(kernel, "library.notes.duplicate", {"id": str(note.id)})
    assert copy.id != note.id and copy.title == f"{note.title} (copy)" and copy.tags == ["keep"]
    assert copy.path != note.path

    gone = call(kernel, "library.notes.delete", {"id": str(note.id)})
    assert gone.kind == "note" and gone.id == note.id
    assert [n.id for n in call(kernel, "library.notes.list").notes] == [copy.id]
    trash = call(kernel, "library.trash.list").items
    assert [(t.kind, t.id) for t in trash] == [("note", note.id)]
    assert not (kernel.vault.root / note.path).exists()
    assert call(kernel, "search.query", {"q": "duong"}).hits[0].note_id == copy.id

    back = call(kernel, "library.notes.restore", {"id": str(note.id)})
    assert back.id == note.id and back.path == note.path and back.tags == ["keep"]
    assert call(kernel, "library.trash.list").items == []
    assert call(kernel, "library.notes.list").total == 2


def test_trash_restore_and_purge_through_the_trash_actions(kernel: Kernel) -> None:
    note = _note(kernel)
    call(kernel, "library.notes.delete", {"id": str(note.id)})
    restored = call(kernel, "library.trash.restore", {"kind": "note", "id": str(note.id)})
    assert restored.id == note.id
    call(kernel, "library.notes.delete", {"id": str(note.id)})
    with pytest.raises(AppError) as live:  # a live note cannot be purged
        call(kernel, "library.trash.purge", {"kind": "note", "id": str(_note(kernel, "B").id)})
    assert live.value.code is ErrorCode.NOT_FOUND
    call(kernel, "library.trash.purge", {"kind": "note", "id": str(note.id)})
    assert call(kernel, "library.trash.list").items == []
    with kernel.uow(write=False) as uow:
        queries = (
            "SELECT COUNT(*) FROM notes WHERE id = :i",
            "SELECT COUNT(*) FROM note_versions WHERE note_id = :i",
            "SELECT COUNT(*) FROM note_props WHERE note_id = :i",
        )
        for query in queries:
            assert uow.session.execute(text(query), {"i": str(note.id)}).scalar_one() == 0, query
    assert not list((kernel.vault.root / ".trash").glob("*.md"))


def test_collections_filing_delete_and_restore(kernel: Kernel) -> None:
    coll = call(kernel, "library.collections.create", {"name": "Tiếng Việt", "description": "d"})
    other = call(kernel, "library.collections.create", {"name": "Other"})
    with pytest.raises(AppError) as dup:
        call(kernel, "library.collections.create", {"name": "tiếng việt"})
    assert dup.value.code is ErrorCode.CONFLICT

    a = _note(kernel, "A", collection_id=str(coll.id))
    b = _note(kernel, "B", collection_id=str(coll.id))
    loose = _note(kernel, "C")
    assert a.path == "notes/a.md" and a.collection_id == coll.id
    listing = call(kernel, "library.collections.list")
    assert {c.name: c.note_count for c in listing.collections} == {"Other": 0, "Tiếng Việt": 2}
    assert listing.unfiled_count == 1
    in_coll = call(kernel, "library.notes.list", {"collection_id": str(coll.id)})
    assert {n.id for n in in_coll.notes} == {a.id, b.id}

    renamed = call(kernel, "library.collections.update", {"id": str(coll.id), "name": "VN"})
    assert renamed.name == "VN" and renamed.description == "d"
    # b moves to another collection while the first one is alive. The rename rewrote its file,
    # so the hash from creation is stale and must be refused; the fresh one works.
    with pytest.raises(AppError) as stale:
        call(
            kernel,
            "library.notes.update",
            {"id": str(b.id), "expected_hash": b.content_hash, "collection_id": str(other.id)},
        )
    assert stale.value.code is ErrorCode.CONFLICT
    fresh = call(kernel, "library.notes.get", {"id": str(b.id)})
    call(
        kernel, "library.notes.update",
        {"id": str(b.id), "expected_hash": fresh.content_hash, "collection_id": str(other.id)},
    )  # fmt: skip

    deleted = call(kernel, "library.collections.delete", {"id": str(coll.id)})
    assert deleted.kind == "collection"
    unfiled = call(kernel, "library.notes.list", {"unfiled": True}).notes
    assert {n.id for n in unfiled} == {a.id, loose.id}  # a was unfiled; b stayed in Other
    assert [(t.kind, t.id) for t in call(kernel, "library.trash.list").items] == [
        ("collection", coll.id)
    ]
    # While trashed, the name is free again and a note cannot be filed into it.
    with pytest.raises(AppError) as gone:
        _note(kernel, "D", collection_id=str(coll.id))
    assert gone.value.code is ErrorCode.NOT_FOUND

    call(kernel, "library.collections.restore", {"id": str(coll.id)})
    refiled = call(kernel, "library.notes.list", {"collection_id": str(coll.id)}).notes
    assert [n.id for n in refiled] == [a.id]  # b is not pulled back from where it was moved
    assert call(kernel, "library.trash.list").items == []


def test_restored_collection_cannot_collide_with_a_new_live_name(kernel: Kernel) -> None:
    first = call(kernel, "library.collections.create", {"name": "Same"})
    call(kernel, "library.collections.delete", {"id": str(first.id)})
    call(kernel, "library.collections.create", {"name": "Same"})
    with pytest.raises(AppError) as err:
        call(kernel, "library.trash.restore", {"kind": "collection", "id": str(first.id)})
    assert err.value.code is ErrorCode.CONFLICT
    call(kernel, "library.trash.purge", {"kind": "collection", "id": str(first.id)})
    assert call(kernel, "library.trash.list").items == []


def test_list_filter_sort_tags_and_search(kernel: Kernel) -> None:
    a = _note(kernel, "Zebra", "Đường phố", tags=["animals", "vi"])
    b = _note(kernel, "Apple", "fruit basket", tags=["vi"])
    assert [
        n.title
        for n in call(kernel, "library.notes.list", {"sort": "title", "direction": "asc"}).notes
    ] == ["Apple", "Zebra"]
    assert [n.id for n in call(kernel, "library.notes.list", {"tag": "#Animals"}).notes] == [a.id]
    assert [n.id for n in call(kernel, "library.notes.list", {"q": "duong pho"}).notes] == [a.id]
    assert call(kernel, "library.notes.list", {"q": "???"}).total == 0
    assert call(kernel, "library.notes.list", {"status": "draft"}).total == 0
    assert call(kernel, "library.notes.list", {"limit": 1, "offset": 1}).total == 2
    counts = {t.tag: t.count for t in call(kernel, "library.tags.list", surface=Surface.AGENT).tags}
    assert counts == {"vi": 2, "animals": 1}
    hits = call(kernel, "search.query", {"q": "đường"}).hits
    assert [(h.note_id, h.origin) for h in hits] == [(a.id, "keyword")] and "Đường phố" in hits[
        0
    ].snippet
    assert b.snippet == "fruit basket"
    for name in ("library.notes.list", "library.notes.get", "library.tags.list", "search.query"):
        assert name in {s.name for s in kernel.registry.for_surface(Surface.AGENT)}


def test_system_info_reports_keyword_only_search(kernel: Kernel) -> None:
    info = call(kernel, "system.info")
    assert info.search_mode == "keyword" and info.embedding_model is None
    assert call(kernel, "search.query", {"q": "anything"}).mode == "keyword"


def test_note_names_avoid_clashes_and_reserved_words(kernel: Kernel) -> None:
    paths = {
        _note(kernel, "Same title").path,
        _note(kernel, "Same title").path,
        _note(kernel, "con").path,
    }
    assert paths == {"notes/same-title.md", "notes/same-title-2.md", "notes/con-note.md"}
    assert _note(kernel, "!!!").path == "notes/note.md"


def test_notes_purge_only_works_on_trashed_notes(kernel: Kernel) -> None:
    note = _note(kernel, "Gone for good")
    with pytest.raises(AppError) as live:
        call(kernel, "library.notes.purge", {"id": str(note.id)})
    assert live.value.code is ErrorCode.NOT_FOUND
    call(kernel, "library.notes.delete", {"id": str(note.id)})
    out = call(kernel, "library.notes.purge", {"id": str(note.id)})
    assert (out.kind, out.id) == ("note", note.id)
    assert call(kernel, "library.trash.list").items == []
    with pytest.raises(AppError):
        call(kernel, "library.notes.get", {"id": str(note.id)})
