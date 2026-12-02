"""Polling file watcher for file triggers: a signature of a vault path, compared tick to tick.

Plain polling keeps this dependency-free and identical on every OS. A watch path is relative to the
vault and may name a folder or one file; hidden entries (`.trash`, `.studiolo`, temp files) never
count as changes.
"""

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
    """Map each watched file to (mtime_ns, size); a missing path is an empty signature."""
    target = (vault / rel).resolve()
    root = vault.resolve()
    if not target.is_relative_to(root):
        return {}
    found: Signature = {}
    candidates = (
        [target] if target.is_file() else sorted(target.rglob("*")) if target.is_dir() else []
    )
    for path in candidates:
        relative = path.relative_to(root).as_posix()
        if not path.is_file() or any(p.startswith(".") for p in PurePosixPath(relative).parts):
            continue
        if path.name.endswith(".tmp"):
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        found[relative] = (stat.st_mtime_ns, stat.st_size)
        if len(found) >= MAX_FILES:
            break
    return found


def changed(before: Signature, after: Signature) -> list[str]:
    """Files added, removed or modified between two signatures (sorted)."""
    names = set(before) | set(after)
    return sorted(n for n in names if before.get(n) != after.get(n))
