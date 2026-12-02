"""Polling file watcher for file triggers: a signature of a vault path, compared tick to tick.

Plain polling keeps this dependency-free and identical on every OS. A watch path is relative to the
vault and may name a folder or one file; hidden entries (`.trash`, `.studiolo`, temp files) never
count as changes.
"""

import os
from pathlib import Path, PurePosixPath

from studiolo.contracts.errors import AppError, ErrorCode

MAX_FILES = 2000
Signature = dict[str, tuple[int, int]]


def check_watch_path(raw: str) -> str:
    """Return a clean vault-relative path, or raise INVALID_INPUT in plain words."""
    cleaned = raw.strip().replace("\\", "/").strip("/")
    parts = PurePosixPath(cleaned).parts
    if not cleaned or ".." in parts or PurePosixPath(cleaned).is_absolute() or ":" in cleaned:
        raise AppError(ErrorCode.INVALID_INPUT, "choose a folder or file inside your vault")
    if any(p.startswith(".") for p in parts):
        raise AppError(ErrorCode.INVALID_INPUT, "hidden folders cannot be watched")
    return cleaned


def signature(vault: Path, rel: str) -> Signature:
    """Map each watched file to (mtime_ns, size); a missing path is an empty signature.

    The walk skips hidden folders without entering them and stops at `MAX_FILES`, so a huge tree
    costs at most that many stats. Changes past the cap are not seen.
    """
    target = (vault / rel).resolve()
    root = vault.resolve()
    if not target.is_relative_to(root):
        return {}
    found: Signature = {}
    if target.is_file():
        _add(found, target, root)
    elif target.is_dir():
        _walk(found, target, root)
    return found


def _add(found: Signature, path: Path, root: Path) -> None:
    relative = path.relative_to(root).as_posix()
    if any(p.startswith(".") for p in PurePosixPath(relative).parts) or path.name.endswith(".tmp"):
        return
    try:
        stat = path.stat()
    except OSError:
        return
    found[relative] = (stat.st_mtime_ns, stat.st_size)


def _walk(found: Signature, folder: Path, root: Path) -> None:
    pending = [folder]
    while pending and len(found) < MAX_FILES:
        current = pending.pop()
        try:
            with os.scandir(current) as entries:
                for entry in sorted(entries, key=lambda e: e.name):
                    if entry.name.startswith("."):
                        continue
                    if entry.is_dir(follow_symlinks=False):
                        pending.append(Path(entry.path))
                    elif entry.is_file(follow_symlinks=False):
                        _add(found, Path(entry.path), root)
                        if len(found) >= MAX_FILES:
                            return
        except OSError:
            continue


def changed(before: Signature, after: Signature) -> list[str]:
    """Files added, removed or modified between two signatures (sorted)."""
    names = set(before) | set(after)
    return sorted(n for n in names if before.get(n) != after.get(n))
