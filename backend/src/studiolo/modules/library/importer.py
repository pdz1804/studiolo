"""Import a folder of Markdown notes: read-only source, new ids, duplicates skipped."""

import hashlib
import os
import re
from pathlib import Path, PurePosixPath
from typing import Any, cast

from sqlalchemy import text

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.library import (
    MAX_BODY,
    ImportedNote,
    ImportFile,
    ImportOutput,
    ImportProblem,
    ImportProblemReason,
)
from studiolo.kernel import ActionContext
from studiolo.modules.library import store
from studiolo.storage import frontmatter
from studiolo.storage.vault import first_heading

MAX_IMPORT_BYTES = MAX_BODY
MAX_IMPORT_FILES = 5000
MAX_IMPORT_TOTAL_BYTES = 50 * 1024 * 1024
MAX_TITLE = 300
MARKDOWN_SUFFIXES = (".md", ".markdown")
_CONTROL = re.compile(r"[\x00-\x1f]")
_DRIVE = re.compile(r"^[A-Za-z]:")


def is_markdown(name: str) -> bool:
    """Return whether the name is a visible Markdown file."""
    parts = name.replace("\\", "/").split("/")
    return not any(part.startswith(".") for part in parts) and name.lower().endswith(
        MARKDOWN_SUFFIXES
    )


def normalize_path(raw: str) -> str | None:
    """Turn a folder-relative path into POSIX form; None when it escapes or is malformed."""
    value = raw.replace("\\", "/").strip()
    if not value or value.startswith("/") or _CONTROL.search(value) or _DRIVE.match(value):
        return None
    parts = value.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    return "/".join(parts)


def source_digest(content: str) -> str:
    """Stable hash of a source file's text, ignoring BOM and line-ending differences."""
    normalized = content.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def existing_hashes(ctx: ActionContext) -> set[str]:
    """Source hashes of notes already imported."""
    rows = ctx.session.execute(
        text("SELECT import_hash FROM note_props WHERE import_hash IS NOT NULL")
    ).all()
    return {str(row[0]) for row in rows}


def _tags_from(meta: dict[str, Any]) -> list[str]:
    raw: object = meta.get("tags")
    if isinstance(raw, list):
        items = cast("list[object]", raw)
        return [str(item).strip() for item in items if item is not None and str(item).strip()]
    if isinstance(raw, str):
        return [part.strip() for part in raw.split(",") if part.strip()]
    return []


def _title_from(meta: dict[str, Any], body: str, rel: str) -> str:
    raw: object = meta.get("title")
    if isinstance(raw, str) and raw.strip():
        title = raw.strip()
    elif (heading := first_heading(body)) is not None:
        title = heading.strip()
    else:
        title = PurePosixPath(rel).stem.strip() or "Note"
    return title[:MAX_TITLE]


def _problem(path: str, reason: ImportProblemReason) -> ImportProblem:
    return ImportProblem(path=path[:1000], reason=reason)


def import_files(ctx: ActionContext, files: list[ImportFile]) -> ImportOutput:
    """Write each unseen Markdown file through the write service; report refusals."""
    imported: list[ImportedNote] = []
    problems: list[ImportProblem] = []
    skipped = 0
    total_bytes = 0
    seen = existing_hashes(ctx)
    for item in files:
        rel = normalize_path(item.path)
        if rel is None:
            problems.append(_problem(item.path, "invalid_path"))
            continue
        if not is_markdown(rel):
            problems.append(_problem(rel, "not_markdown"))
            continue
        size = len(item.content.encode("utf-8"))
        if size > MAX_IMPORT_BYTES:
            problems.append(_problem(rel, "too_large"))
            continue
        digest = source_digest(item.content)
        if digest in seen:
            skipped += 1
            continue
        if total_bytes + size > MAX_IMPORT_TOTAL_BYTES:
            problems.append(_problem(rel, "total_too_large"))
            continue
        try:
            meta, body = frontmatter.parse(item.content)
        except (AppError, UnicodeDecodeError):
            problems.append(_problem(rel, "invalid_frontmatter"))
            continue
        title = _title_from(meta, body, rel)
        rec = store.write_note(
            ctx,
            title=title,
            body=body,
            tags=_tags_from(meta),
            author="user",
            extra={"author": "user", "import_hash": digest},
        )
        seen.add(digest)
        total_bytes += size
        imported.append(ImportedNote(path=rel, id=rec.id, title=title))
    return ImportOutput(imported=imported, skipped=skipped, problems=problems)


def read_folder(folder: Path) -> tuple[list[ImportFile], list[ImportProblem]]:
    """Read Markdown files under `folder` without ever writing; report unsafe or bad files."""
    try:
        root = folder.resolve(strict=True)
    except OSError as exc:
        raise AppError(ErrorCode.NOT_FOUND, "folder not found") from exc
    if not root.is_dir():
        raise AppError(ErrorCode.INVALID_INPUT, "path is not a folder")
    files: list[ImportFile] = []
    problems: list[ImportProblem] = []

    def rel_of(path: Path) -> str:
        return path.relative_to(root).as_posix()

    def on_error(error: OSError) -> None:
        if not isinstance(error.filename, str):
            return
        path = Path(error.filename)
        try:
            rel = rel_of(path)
        except ValueError:
            rel = error.filename
        problems.append(_problem(rel, "unreadable"))

    total_bytes = 0
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False, onerror=on_error):
        current = Path(dirpath)
        keep: list[str] = []
        for name in sorted(dirnames):
            if name.startswith("."):
                continue
            candidate = current / name
            if candidate.is_symlink() or candidate.is_junction():
                try:
                    resolved = candidate.resolve(strict=True)
                except OSError:
                    problems.append(_problem(rel_of(candidate), "unreadable"))
                    continue
                if not resolved.is_relative_to(root):
                    problems.append(_problem(rel_of(candidate), "outside_folder"))
                continue
            keep.append(name)
        dirnames[:] = keep
        for name in sorted(filenames):
            if not is_markdown(name):
                continue
            path = current / name
            rel = rel_of(path)
            if len(files) >= MAX_IMPORT_FILES:
                problems.append(_problem(rel, "too_many_files"))
                continue
            try:
                resolved = path.resolve(strict=True)
            except OSError:
                problems.append(_problem(rel, "unreadable"))
                continue
            if not resolved.is_relative_to(root):
                problems.append(_problem(rel, "outside_folder"))
                continue
            try:
                size = resolved.stat().st_size
                if size > MAX_IMPORT_BYTES:
                    problems.append(_problem(rel, "too_large"))
                    continue
                if total_bytes + size > MAX_IMPORT_TOTAL_BYTES:
                    problems.append(_problem(rel, "total_too_large"))
                    continue
                data = resolved.read_bytes()
            except OSError:
                problems.append(_problem(rel, "unreadable"))
                continue
            if len(data) > MAX_IMPORT_BYTES:
                problems.append(_problem(rel, "too_large"))
                continue
            if total_bytes + len(data) > MAX_IMPORT_TOTAL_BYTES:
                problems.append(_problem(rel, "total_too_large"))
                continue
            try:
                content = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                problems.append(_problem(rel, "not_utf8"))
                continue
            files.append(ImportFile(path=rel, content=content))
            total_bytes += len(data)
    return files, problems
