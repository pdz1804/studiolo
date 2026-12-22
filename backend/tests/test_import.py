"""Import a folder of Markdown notes: read-only source, new ids, duplicates and refusals."""

import json
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from typer.testing import CliRunner

from studiolo.api.app import default_registry
from studiolo.cli.main import app
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import ImportOutput
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.modules.library import importer
from studiolo.storage.paths import StudioloHome

runner = CliRunner()


def run(*args: str) -> Any:
    result = runner.invoke(app, list(args))
    assert result.exit_code == 0, result.output
    return result


def snapshot(folder: Path) -> dict[str, tuple[int, int]]:
    return {
        path.relative_to(folder).as_posix(): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(folder.rglob("*"))
        if path.is_file()
    }


def write(path: Path, content: str | bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")


def test_cli_import_keeps_the_source_new_ids_tags_and_skips_a_second_run(
    isolated_home: Path,
) -> None:
    folder = isolated_home.parent / "source"
    write(
        folder / "a.md",
        "---\nid: 11111111-1111-1111-1111-111111111111\ntitle: Front title\ntags:\n"
        "  - Study\n  - '#vi'\n---\nBody here.\n",
    )
    write(folder / "b.md", "# Heading name\n\nBody b.\n")
    write(folder / "sub" / "c.md", "Just text.")
    write(folder / "Ghi chép tiếng Việt.md", "Nội dung tiếng Việt.")
    write(folder / "ignore.txt", "not a note")
    before = snapshot(folder)

    first = json.loads(run("import", str(folder), "--json").output)
    assert len(first["imported"]) == 4 and first["skipped"] == 0 and first["problems"] == []
    assert snapshot(folder) == before

    notes = json.loads(run("note", "list", "--json").output)["notes"]
    by_title = {note["title"]: note for note in notes}
    assert set(by_title) == {"Front title", "Heading name", "c", "Ghi chép tiếng Việt"}
    assert by_title["Front title"]["tags"] == ["study", "vi"]
    assert by_title["Front title"]["id"] != "11111111-1111-1111-1111-111111111111"
    assert len({note["id"] for note in notes}) == 4
    for note in notes:
        UUID(note["id"])
        raw = (StudioloHome.resolve().vault_dir / note["path"]).read_text(encoding="utf-8")
        assert f"id: {note['id']}" in raw

    kernel = Kernel(StudioloHome.resolve(), default_registry())
    try:
        with kernel.uow(write=False) as uow:
            rows = uow.session.execute(
                text("SELECT payload FROM outbox WHERE topic = 'note.written'")
            ).all()
    finally:
        kernel.close()
    event_ids = {json.loads(str(row[0]))["id"] for row in rows}
    assert event_ids == {note["id"] for note in notes}

    second = json.loads(run("import", str(folder), "--json").output)
    assert second["imported"] == [] and second["skipped"] == 4 and second["problems"] == []
    assert json.loads(run("note", "list", "--json").output)["total"] == 4
    assert snapshot(folder) == before


def test_folder_import_reports_bad_files_without_crashing(isolated_home: Path) -> None:
    folder = isolated_home.parent / "mixed"
    write(folder / "good.md", "# Good\n\nFine.")
    write(folder / "big.md", b"x" * (importer.MAX_IMPORT_BYTES + 1))
    write(folder / "binary.md", b"\xff\xfe\xfa\x00")
    write(folder / "broken.md", "---\n: [\n---\nBody")
    before = snapshot(folder)

    result = json.loads(run("import", str(folder), "--json").output)
    assert [item["title"] for item in result["imported"]] == ["Good"]
    reasons = {problem["path"]: problem["reason"] for problem in result["problems"]}
    assert reasons == {
        "big.md": "too_large",
        "binary.md": "not_utf8",
        "broken.md": "invalid_frontmatter",
    }
    assert snapshot(folder) == before
    missing = runner.invoke(app, ["import", str(folder / "gone")])
    assert missing.exit_code == 1


def test_symlinks_that_leave_the_folder_are_refused(tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    write(outside / "secret.md", "# Secret")
    folder = tmp_path / "folder"
    write(folder / "ok.md", "# Ok")
    try:
        (folder / "link.md").symlink_to(outside / "secret.md")
        (folder / "linked-dir").symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("creating symlinks is not allowed on this machine")

    files, problems = importer.read_folder(folder)
    assert [item.path for item in files] == ["ok.md"]
    found = {(problem.path, problem.reason) for problem in problems}
    assert ("link.md", "outside_folder") in found
    assert ("linked-dir", "outside_folder") in found


def test_action_is_human_only_and_guards_paths_and_duplicates(kernel: Kernel) -> None:
    spec = kernel.registry.get("library.import")
    assert spec.surfaces == frozenset({Surface.UI, Surface.CLI})
    with pytest.raises(AppError) as exc:
        invoke(
            kernel,
            "library.import",
            {"files": [{"path": "a.md", "content": "# A"}]},
            CallerContext(surface=Surface.MCP, actor="mcp"),
        )
    assert exc.value.code is ErrorCode.SURFACE_NOT_EXPOSED

    caller = CallerContext(surface=Surface.UI, actor="user")
    output = invoke(
        kernel,
        "library.import",
        {
            "files": [
                {"path": "../outside.md", "content": "# No"},
                {"path": "/abs.md", "content": "# No"},
                {"path": "C:\\evil.md", "content": "# No"},
                {"path": "notes.txt", "content": "No"},
                {"path": "ok.md", "content": "# Ok\n\nSame content."},
                {"path": "copy.md", "content": "# Ok\n\nSame content."},
            ]
        },
        caller,
    ).output
    assert isinstance(output, ImportOutput)
    assert len(output.imported) == 1 and output.skipped == 1
    reasons = {(problem.path, problem.reason) for problem in output.problems}
    assert ("../outside.md", "invalid_path") in reasons
    assert ("/abs.md", "invalid_path") in reasons
    assert ("C:\\evil.md", "invalid_path") in reasons
    assert ("notes.txt", "not_markdown") in reasons


def test_upload_route_imports_reports_and_skips_duplicates(client: TestClient) -> None:
    def upload(path: str, content: bytes | str) -> Any:
        body = content.encode("utf-8") if isinstance(content, str) else content
        return client.post(f"/api/library/import?path={path}", content=body)

    first = upload("Ghi%20ch%C3%A9p.md", "# Ghi chép\n\nNội dung.")
    assert first.status_code == 200, first.text
    assert first.json()["imported"][0]["title"] == "Ghi chép"
    again = upload("other.md", "# Ghi chép\n\nNội dung.")
    assert again.status_code == 200
    assert again.json()["imported"] == [] and again.json()["skipped"] == 1

    traversal = upload("..%2Fevil.md", "# Evil")
    assert traversal.status_code == 200
    assert traversal.json()["problems"][0]["reason"] == "invalid_path"
    huge = upload("huge.md", b"x" * (importer.MAX_IMPORT_BYTES + 1))
    assert huge.json()["problems"][0]["reason"] == "too_large"
    binary = upload("binary.md", b"\xff\xfe\xfa")
    assert binary.json()["problems"][0]["reason"] == "not_utf8"
    text_file = upload("notes.txt", "text")
    assert text_file.json()["problems"][0]["reason"] == "not_markdown"
