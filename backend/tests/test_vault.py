"""Vault write service: atomic writes, reindex determinism, Vietnamese search, trash."""

import pytest
from sqlalchemy import text

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.ids import new_id
from studiolo.contracts.notes import NoteStatus
from studiolo.kernel import Kernel
from studiolo.storage import frontmatter
from studiolo.storage.note_index import list_all
from studiolo.storage.reindex import reindex
from studiolo.storage.search import match_query, search_notes
from studiolo.storage.uow import unit_of_work, write_temp


def _write(kernel: Kernel, path: str, title: str, body: str = "", **kw: object):
    with kernel.uow() as uow:
        return kernel.vault.write_note(uow, path=path, title=title, body=body, **kw)  # type: ignore[arg-type]


def _snapshot(kernel: Kernel) -> dict[str, list[tuple[object, ...]]]:
    """Full index state; autoincrement ids are left out so runs compare equal."""
    with kernel.uow() as uow:
        notes = [tuple(n.model_dump().values()) for n in list_all(uow.session)]
        chunks = [
            tuple(r)
            for r in uow.session.execute(
                text("SELECT note_id, ord, text FROM chunks ORDER BY note_id, ord")
            )
        ]
        fts = [
            tuple(r)
            for r in uow.session.execute(
                text("SELECT note_id, title, body FROM notes_fts ORDER BY note_id")
            )
        ]
    return {"notes": notes, "chunks": chunks, "fts": fts}


def test_write_creates_file_with_uuid_frontmatter_and_index(kernel: Kernel) -> None:
    rec = _write(kernel, "a/note.md", "Hello", "body text")
    data = (kernel.vault.root / "a/note.md").read_bytes()
    meta, body = frontmatter.parse(data.decode())
    assert meta["id"] == str(rec.id) and meta["title"] == "Hello"
    assert body == "body text" and rec.content_hash == frontmatter.content_hash(data)
    with kernel.uow() as uow:
        assert [n.id for n in list_all(uow.session)] == [rec.id]
        assert uow.session.execute(text("SELECT COUNT(*) FROM outbox")).scalar() == 1


def test_update_keeps_id_and_unknown_frontmatter_keys(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "One", "v1")
    path = kernel.vault.root / "n.md"
    meta, body = frontmatter.parse(path.read_text(encoding="utf-8"))
    path.write_bytes(frontmatter.render({**meta, "custom": "keep"}, body))
    with kernel.uow() as uow:  # refresh the index row after the manual edit
        reindex(kernel.vault, uow)
    again = _write(kernel, "n.md", "Two", "v2", status=NoteStatus.ACCEPTED)
    meta2, _ = frontmatter.parse(path.read_text(encoding="utf-8"))
    assert again.id == rec.id and meta2["custom"] == "keep" and meta2["status"] == "accepted"


def test_expected_hash_detects_concurrent_change(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "One")
    _write(kernel, "n.md", "Two")
    with pytest.raises(AppError) as err:
        _write(kernel, "n.md", "Three", expected_hash=rec.content_hash)
    assert err.value.code is ErrorCode.CONFLICT


@pytest.mark.parametrize("bad", ["../x.md", "/abs.md", "a/.hidden.md", "x.txt", ".trash/x.md", ""])
def test_invalid_paths_are_rejected(kernel: Kernel, bad: str) -> None:
    with pytest.raises(AppError) as err:
        _write(kernel, bad, "t")
    assert err.value.code is ErrorCode.INVALID_PATH


def test_reindex_reproduces_index_after_rows_are_deleted(kernel: Kernel) -> None:
    _write(kernel, "a.md", "Tiếng Việt", "Chào buổi sáng.\n\nĐây là ghi chú.")
    _write(kernel, "dir/b.md", "Second", "x" * 2000)
    trashed = _write(kernel, "c.md", "Gone", "soon")
    with kernel.uow() as uow:
        kernel.vault.trash_note(uow, trashed.id)
    (kernel.vault.root / "dropped.md").write_text("# Dropped\n\nhand written", encoding="utf-8")
    with kernel.uow() as uow:
        first = reindex(kernel.vault, uow)  # completes the dropped note's frontmatter
    assert first.added == 1
    before = _snapshot(kernel)
    assert len(before["notes"]) == 4 and len(before["fts"]) == 3  # trashed note is not searchable

    with kernel.uow() as uow:
        for table in ("notes_fts", "chunks", "notes"):
            uow.session.execute(text(f"DELETE FROM {table}"))
    assert _snapshot(kernel) == {"notes": [], "chunks": [], "fts": []}
    with kernel.uow() as uow:
        report = reindex(kernel.vault, uow)
    assert report.added == 4 and report.skipped == []
    assert _snapshot(kernel) == before  # same rows, hashes, timestamps, chunks and FTS entries

    with kernel.uow() as uow:
        second = reindex(kernel.vault, uow)
    assert (second.added, second.updated, second.removed, second.unchanged) == (0, 0, 0, 4)
    assert _snapshot(kernel) == before


def test_reindex_of_hand_dropped_notes_is_stable_across_runs(kernel: Kernel) -> None:
    plain = kernel.vault.root / "plain.md"
    plain.write_text("# Plain\n\nno frontmatter", encoding="utf-8")
    half = kernel.vault.root / "half.md"  # has an id but no timestamps
    half.write_text(f"---\nid: {new_id()}\ntitle: Half\n---\nbody", encoding="utf-8")
    with kernel.uow() as uow:
        assert reindex(kernel.vault, uow).added == 2
    before = _snapshot(kernel)
    for _ in range(2):
        with kernel.uow() as uow:
            again = reindex(kernel.vault, uow)
        assert (again.added, again.updated, again.unchanged) == (0, 0, 2)
    assert _snapshot(kernel) == before
    # Files that already had an id are never rewritten; the id-less one only gained keys.
    assert half.read_text(encoding="utf-8").startswith("---\nid: ")
    assert "created" not in frontmatter.parse(half.read_text(encoding="utf-8"))[0]
    gained = frontmatter.parse(plain.read_text(encoding="utf-8"))[0]
    assert {"id", "created", "updated"} <= set(gained)
    assert plain.read_text(encoding="utf-8").endswith("# Plain\n\nno frontmatter")


def test_reindex_removes_vanished_files_and_skips_dot_dirs(kernel: Kernel) -> None:
    rec = _write(kernel, "a.md", "A")
    (kernel.vault.root / "a.md").unlink()
    ignored = kernel.vault.root / ".obsidian"
    ignored.mkdir()
    (ignored / "x.md").write_text("junk", encoding="utf-8")
    (kernel.vault.root / ".a.md.1.tmp").write_text("partial", encoding="utf-8")
    with kernel.uow() as uow:
        report = reindex(kernel.vault, uow, force=True)  # the only row goes: needs force
        assert report.removed == 1 and report.added == 0
        assert list_all(uow.session) == []
    assert rec.id


def test_reindex_copy_gets_a_fresh_id_and_the_indexed_path_keeps_its_own(kernel: Kernel) -> None:
    rec = _write(kernel, "orig.md", "Orig")
    original = (kernel.vault.root / "orig.md").read_bytes()
    (kernel.vault.root / "copy.md").write_bytes(original)  # sorts before orig.md
    (kernel.vault.root / "bad.md").write_text("---\n: [unclosed\n---\nx", encoding="utf-8")
    with kernel.uow() as uow:
        report = reindex(kernel.vault, uow)
        rows = {n.path: n for n in list_all(uow.session)}
    assert (report.added, report.updated, report.unchanged) == (1, 0, 1)
    assert report.skipped == ["bad.md"]  # unparsable files are reported, never rewritten
    (moved,) = report.reassigned
    assert (moved.path, moved.old_id) == ("copy.md", str(rec.id))
    assert rows["orig.md"].id == rec.id and str(rows["copy.md"].id) == moved.new_id != str(rec.id)
    # Only the id line differs between the copy and the original.
    expected = original.replace(str(rec.id).encode(), moved.new_id.encode())
    assert (kernel.vault.root / "copy.md").read_bytes() == expected
    assert (kernel.vault.root / "orig.md").read_bytes() == original
    # The original path stays writable: it is indexed, so no "run reindex" dead end.
    assert _write(kernel, "orig.md", "Orig v2").id == rec.id
    with kernel.uow() as uow:  # a second run finds nothing left to fix
        assert reindex(kernel.vault, uow).reassigned == []


def test_fts_matches_vietnamese_with_and_without_diacritics(kernel: Kernel) -> None:
    rec = _write(kernel, "vi.md", "Học tiếng Việt", "Đường đến trường rất đẹp.")
    other = _write(kernel, "en.md", "English", "nothing relevant")
    with kernel.uow() as uow:
        for query in ("tiếng việt", "tieng viet", "TIENG VIET", "duong", "đường"):
            assert search_notes(uow.session, query) == [str(rec.id)], query
        assert search_notes(uow.session, "relevant") == [str(other.id)]
        assert search_notes(uow.session, '"; DROP') == []
        assert search_notes(uow.session, "   ") == []
    assert match_query("a b") == '"a"* "b"*'


def test_trash_and_restore_round_trip(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "Keep me", "searchable words")
    original = (kernel.vault.root / "n.md").read_text(encoding="utf-8")
    with kernel.uow() as uow:
        trashed = kernel.vault.trash_note(uow, rec.id)
    assert not (kernel.vault.root / "n.md").exists()
    assert (kernel.vault.root / f".trash/{rec.id}.md").exists() and trashed.deleted_at
    with kernel.uow() as uow:
        assert search_notes(uow.session, "searchable") == []
    with kernel.uow() as uow:
        restored = kernel.vault.restore_note(uow, rec.id)
    assert restored.deleted_at is None and restored.path == "n.md"
    assert (kernel.vault.root / "n.md").read_text(encoding="utf-8") == original
    with kernel.uow() as uow:
        assert search_notes(uow.session, "searchable") == [str(rec.id)]


def test_restore_refuses_when_original_path_is_taken(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "Old")
    with kernel.uow() as uow:
        kernel.vault.trash_note(uow, rec.id)
    _write(kernel, "n.md", "New")
    with pytest.raises(AppError) as err, kernel.uow() as uow:
        kernel.vault.restore_note(uow, rec.id)
    assert err.value.code is ErrorCode.CONFLICT


def test_trash_unknown_note_is_not_found(kernel: Kernel) -> None:
    with pytest.raises(AppError) as err, kernel.uow() as uow:
        kernel.vault.trash_note(uow, new_id())
    assert err.value.code is ErrorCode.NOT_FOUND


def test_origin_markers_recognise_self_writes(kernel: Kernel) -> None:
    _write(kernel, "n.md", "Mine")
    path = kernel.vault.root / "n.md"
    assert kernel.vault.markers.is_self_write(path)
    assert kernel.vault.markers.external_changes([path]) == []
    path.write_text("edited elsewhere", encoding="utf-8")
    assert kernel.vault.markers.external_changes([path]) == [path]


def test_interrupted_rename_leaves_old_note_and_no_partial_state(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = _write(kernel, "n.md", "Original", "old body")
    path = kernel.vault.root / "n.md"
    before = path.read_bytes()

    def boom(*_: object) -> None:
        raise OSError("disk exploded")

    monkeypatch.setattr("studiolo.storage.uow.os.replace", boom)
    with pytest.raises(AppError, match="disk exploded") as err:
        _write(kernel, "n.md", "Changed", "new body")
    assert err.value.code is ErrorCode.VAULT_ERROR
    with pytest.raises(AppError, match="disk exploded"):
        _write(kernel, "fresh.md", "Fresh")
    monkeypatch.undo()

    assert path.read_bytes() == before
    assert not (kernel.vault.root / "fresh.md").exists()
    assert [p.name for p in kernel.vault.root.iterdir() if p.name.endswith(".tmp")] == []
    with kernel.uow() as uow:
        rows = list_all(uow.session)
        assert [(r.id, r.content_hash) for r in rows] == [(rec.id, rec.content_hash)]
        assert uow.session.execute(text("SELECT COUNT(*) FROM outbox")).scalar() == 1


def test_commit_failure_after_rename_restores_files(kernel: Kernel) -> None:
    rec = _write(kernel, "n.md", "Original", "old body")
    path = kernel.vault.root / "n.md"
    before = path.read_bytes()

    def failing_commit() -> None:
        raise RuntimeError("commit failed")

    with pytest.raises(RuntimeError, match="commit failed"):  # existing note: bytes come back
        with unit_of_work(kernel.db.engine) as uow:
            kernel.vault.write_note(uow, path="n.md", title="Changed", body="new")
            uow.session.commit = failing_commit  # type: ignore[method-assign]
    assert path.read_bytes() == before

    with pytest.raises(RuntimeError, match="commit failed"):  # new note: file is removed
        with unit_of_work(kernel.db.engine) as uow:
            kernel.vault.write_note(uow, path="new.md", title="N", body="x")
            uow.session.commit = failing_commit  # type: ignore[method-assign]
    assert not (kernel.vault.root / "new.md").exists()
    with kernel.uow() as uow:
        assert [r.id for r in list_all(uow.session)] == [rec.id]


def test_concurrent_writers_never_share_a_temp_file(kernel: Kernel) -> None:
    target = kernel.vault.root / "same.md"
    first, second = write_temp(target, b"one"), write_temp(target, b"two")
    assert first != second and first.read_bytes() == b"one" and second.read_bytes() == b"two"
    first.unlink()
    second.unlink()


def test_body_error_inside_unit_of_work_discards_temp_files(kernel: Kernel) -> None:
    with pytest.raises(ValueError, match="nope"), unit_of_work(kernel.db.engine) as uow:
        kernel.vault.write_note(uow, path="x.md", title="X", body="b")
        raise ValueError("nope")
    assert list(kernel.vault.root.iterdir()) == []
