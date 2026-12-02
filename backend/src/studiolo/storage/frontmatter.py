"""Markdown notes with YAML frontmatter: parse and render, preserving unknown keys."""

import hashlib
import re
from typing import Any

import yaml

from studiolo.contracts.errors import AppError, ErrorCode

FENCE = "---"
# Keys written first and in this order so notes diff cleanly in git.
KEY_ORDER = ("id", "title", "status", "tainted", "created", "updated")
# Anchored fences: a line that is exactly `---` (trailing blanks allowed), never `----` or `--- x`.
_FRONTMATTER = re.compile(r"\A---[ \t]*\n(?:(?P<block>.*?)\n)?---[ \t]*(?:\n|\Z)", re.DOTALL)
_OPENING_FENCE = re.compile(rb"\A---[ \t]*\r?\n")
BOM = b"\xef\xbb\xbf"


def content_hash(data: bytes) -> str:
    """SHA-256 of the exact file bytes."""
    return hashlib.sha256(data).hexdigest()


def parse(text: str) -> tuple[dict[str, Any], str]:
    """Split a note into (frontmatter dict, body). No frontmatter yields ({}, whole text)."""
    text = text.lstrip("﻿").replace("\r\n", "\n")
    match = _FRONTMATTER.match(text)
    if match is None:
        return {}, text
    block = match.group("block") or ""
    try:
        loaded: object = yaml.safe_load(block) if block.strip() else {}
    except yaml.YAMLError as exc:
        raise AppError(ErrorCode.VAULT_ERROR, "note has invalid YAML frontmatter") from exc
    if not isinstance(loaded, dict):
        raise AppError(ErrorCode.VAULT_ERROR, "note frontmatter must be a mapping")
    meta: dict[str, Any] = {str(k): v for k, v in loaded.items()}  # type: ignore[reportUnknownVariableType]  # yaml is untyped
    return meta, text[match.end() :]


def inject_keys(raw: bytes, keys: dict[str, str]) -> bytes:
    """Add `keys` to a note's frontmatter by text insertion, leaving every other byte alone.

    Keeps the BOM, line endings, comments and the body exactly as they were. Without frontmatter
    a new block is prepended; with one, the lines go right after the opening fence.
    """
    bom = BOM if raw.startswith(BOM) else b""
    rest = raw[len(bom) :]
    eol = "\r\n" if b"\r\n" in rest else "\n"
    lines = "".join(f'{key}: "{value}"{eol}' for key, value in keys.items()).encode()
    fence = _OPENING_FENCE.match(rest)
    if fence is not None:
        return bom + rest[: fence.end()] + lines + rest[fence.end() :]
    return bom + f"---{eol}".encode() + lines + f"---{eol}".encode() + rest


def render(meta: dict[str, Any], body: str) -> bytes:
    """Serialize frontmatter (known keys first) plus body to UTF-8 bytes with LF endings."""
    ordered = {k: meta[k] for k in KEY_ORDER if k in meta}
    ordered.update({k: v for k, v in meta.items() if k not in ordered})
    # PyYAML's stub leaves `width` as Unknown, hence the ignore.
    block = yaml.safe_dump(  # pyright: ignore[reportUnknownMemberType]
        ordered, sort_keys=False, allow_unicode=True, default_flow_style=False
    )
    return f"{FENCE}\n{block}{FENCE}\n{body}".encode()
