"""Skills on disk (Agent Skills format): a folder with a SKILL.md, in two tiers (ADR 0006).

System skills ship in `system/skills/<name>/` and are read-only. Yours live in
`vault/.studiolo/skills/<name>/`; a deleted one moves to `skills-trash` so Undo can bring it back.
Everything is read from disk on every call, so a folder dropped in by hand shows up at once
without a restart. A SKILL.md that does not parse is reported with its error and left untouched.
"""

import logging
import os
import re
import shutil
import time
from pathlib import Path
from typing import cast

import yaml
from pydantic import ValidationError

from studiolo.agents.specs import slugify
from studiolo.contracts.agents import Tier
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.skills import SkillManifest, SkillRecord
from studiolo.storage.paths import StudioloHome

log = logging.getLogger(__name__)
SYSTEM_DIR = Path(__file__).resolve().parent.parent / "system" / "skills"
MAX_FILE_BYTES = 64_000
MAX_RESOURCES = 50
SKILL_FILE = "SKILL.md"
_FRONT = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)


def yours_dir(home: StudioloHome) -> Path:
    """Folder holding the owner's skills."""
    return home.vault_dir / ".studiolo" / "skills"


def trash_dir(home: StudioloHome) -> Path:
    """Folder holding deleted skills of Yours."""
    return home.vault_dir / ".studiolo" / "skills-trash"


def split_skill_md(text: str) -> tuple[dict[str, object], str]:
    """Split a SKILL.md into its frontmatter mapping and its Markdown body."""
    found = _FRONT.match(text)
    if found is None:
        raise ValueError("the file must start with a --- frontmatter block (name, description)")
    loaded = yaml.safe_load(found.group(1))
    if not isinstance(loaded, dict):
        raise ValueError("the frontmatter is not a YAML mapping")
    return {str(k): v for k, v in cast("dict[object, object]", loaded).items()}, text[
        found.end() :
    ].strip()


def render_skill_md(
    manifest: SkillManifest, body: str, extra: dict[str, object] | None = None
) -> str:
    """Render a SKILL.md document; `extra` keeps frontmatter fields the app does not know."""
    front: str = yaml.safe_dump(  # pyright: ignore[reportUnknownMemberType]  # stubs are loose
        {**(extra or {}), **manifest.model_dump()}, sort_keys=False, allow_unicode=True, width=100
    )
    return f"---\n{front}---\n\n{body.strip()}\n"


def _resources(folder: Path) -> list[str]:
    found: list[str] = []
    for current, dirs, files in os.walk(folder, followlinks=False):
        dirs[:] = sorted(d for d in dirs if not (Path(current) / d).is_symlink())
        for name in sorted(files):
            path = Path(current) / name
            if path.is_symlink() or (path.parent == folder and name == SKILL_FILE):
                continue
            if len(found) < MAX_RESOURCES:
                found.append(path.relative_to(folder).as_posix())
    return sorted(found)


def _why(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(
            f"{'.'.join(str(p) for p in e['loc']) or 'file'}: {e['msg']}" for e in exc.errors()
        )
    return str(exc)


def _read(folder: Path, tier: Tier) -> SkillRecord | None:
    skill_id = folder.name
    path = folder / SKILL_FILE
    try:
        if path.is_symlink():
            raise ValueError("SKILL.md is a link; links are never followed")
        if path.stat().st_size > MAX_FILE_BYTES:
            raise ValueError("SKILL.md is larger than 64 KB")
        text = path.read_text(encoding="utf-8")
        front, body = split_skill_md(text)
        manifest = SkillManifest.model_validate(front)
        if manifest.name != skill_id:
            raise ValueError(f"the name '{manifest.name}' must match the folder name '{skill_id}'")
        if not body:
            raise ValueError("the skill has no instructions after the frontmatter")
    except FileNotFoundError:
        return None  # the folder was moved or deleted while we were reading the list
    except (OSError, ValueError, yaml.YAMLError, ValidationError) as exc:
        log.warning("skill folder %s is not usable: %s", folder, exc)
        return SkillRecord(id=skill_id, tier=tier, manifest=None, error=_why(exc))
    return SkillRecord(
        id=skill_id, tier=tier, manifest=manifest, body=body, skill_md=text,
        resources=_resources(folder),
    )  # fmt: skip


def _load_dir(directory: Path, tier: Tier) -> list[SkillRecord]:
    if not directory.is_dir():
        return []
    found = (
        _read(p, tier)
        for p in sorted(directory.iterdir())
        if not p.is_symlink() and (p / SKILL_FILE).is_file()
    )
    return [record for record in found if record is not None]


def system_skills() -> list[SkillRecord]:
    """Load the skills that ship with the app."""
    return _load_dir(SYSTEM_DIR, "system")


def your_skills(home: StudioloHome) -> list[SkillRecord]:
    """Load the owner's skills."""
    return _load_dir(yours_dir(home), "yours")


def trashed_skills(home: StudioloHome) -> list[SkillRecord]:
    """Load deleted skills of Yours that can still come back."""
    return _load_dir(trash_dir(home), "yours")


def all_skills(home: StudioloHome) -> list[SkillRecord]:
    """Yours first, then System."""
    return [*your_skills(home), *system_skills()]


def find(home: StudioloHome, skill_id: str) -> SkillRecord:
    """Look a skill up (Yours first), or raise NOT_FOUND."""
    for record in all_skills(home):
        if record.id == skill_id:
            return record
    raise AppError(ErrorCode.NOT_FOUND, f"no skill named '{skill_id}'")


def usable(home: StudioloHome, skill_id: str) -> SkillRecord:
    """Like `find`, but the skill must also have loaded (a broken file is INVALID_INPUT)."""
    record = find(home, skill_id)
    if record.manifest is None:
        raise AppError(ErrorCode.INVALID_INPUT, f"the skill '{skill_id}' has a broken file")
    return record


def taken_ids(home: StudioloHome) -> set[str]:
    """Every name in use by System, Yours or the trash (a restored skill must not collide)."""
    return {r.id for r in [*system_skills(), *your_skills(home), *trashed_skills(home)]}


def free_id(home: StudioloHome, wanted: str) -> str:
    """Return `wanted`, or the first `wanted-2`, `wanted-3`... that nobody uses."""
    used = taken_ids(home)
    if wanted not in used:
        return wanted
    n = 2
    while f"{wanted}-{n}" in used:
        n += 1
    return f"{wanted}-{n}"


def slug(name: str) -> str:
    """Turn a display name into a skill name."""
    folded = slugify(name).removeprefix("agent-")
    return folded if folded and folded[0].isalpha() else f"skill-{folded}".strip("-")


def write_yours(home: StudioloHome, manifest: SkillManifest, body: str) -> None:
    """Write one of Yours atomically (temp file, then rename)."""
    folder = yours_dir(home) / manifest.name
    folder.mkdir(parents=True, exist_ok=True)
    temp = folder / f".{SKILL_FILE}.tmp"
    temp.write_text(render_skill_md(manifest, body, _existing_front(folder)), encoding="utf-8")
    os.replace(temp, folder / SKILL_FILE)


def _existing_front(folder: Path) -> dict[str, object]:
    """Read the frontmatter already on disk, so a rewrite keeps the fields the app ignores."""
    path = folder / SKILL_FILE
    try:
        if path.is_symlink():
            return {}
        return split_skill_md(path.read_text(encoding="utf-8"))[0]
    except (OSError, ValueError, yaml.YAMLError):
        return {}


def copy_folder(source: Path, target: Path) -> None:
    """Copy a whole skill folder (resources included) to a new name."""
    shutil.copytree(source, target, symlinks=True)  # a link is copied as a link, never followed


def folder_of(home: StudioloHome, record: SkillRecord) -> Path:
    """Return the folder a loaded skill lives in."""
    base = SYSTEM_DIR if record.tier == "system" else yours_dir(home)
    return base / record.id


def _inside(path: Path, folder: Path) -> bool:
    return path.resolve().parent == folder.resolve()


def _move(source: Path, target: Path) -> None:
    """Rename a folder, retrying briefly: on Windows a list scan can hold it for a moment."""
    for attempt in range(5):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.05 * (attempt + 1))


def move_to_trash(home: StudioloHome, skill_id: str) -> None:
    """Move one of Yours into the skill trash."""
    source = yours_dir(home) / skill_id
    if not _inside(source, yours_dir(home)):
        raise AppError(ErrorCode.INVALID_INPUT, "that is not a skill name")
    if not source.is_dir():
        raise AppError(ErrorCode.NOT_FOUND, f"no skill of yours named '{skill_id}'")
    trash_dir(home).mkdir(parents=True, exist_ok=True)
    target = trash_dir(home) / skill_id
    if target.exists() or target.is_symlink():  # the name is already in the trash: take a free one
        used = {p.name for p in trash_dir(home).iterdir()}
        n = 2
        while f"{skill_id[:44]}-{n}" in used:
            n += 1
        target = trash_dir(home) / f"{skill_id[:44]}-{n}"
    _move(source, target)
    if target.name != skill_id:
        _rename_in_file(target, target.name)


def _rename_in_file(folder: Path, name: str) -> None:
    """Make the skill file name itself after its folder (a broken file is left as it is)."""
    path = folder / SKILL_FILE
    try:
        front, body = split_skill_md(path.read_text(encoding="utf-8"))
        manifest = SkillManifest.model_validate({**front, "name": name})
    except (OSError, ValueError, yaml.YAMLError, ValidationError):
        return
    path.write_text(render_skill_md(manifest, body, front), encoding="utf-8")


def restore_from_trash(home: StudioloHome, skill_id: str) -> None:
    """Bring a deleted skill back, unless a live one took its name."""
    source = trash_dir(home) / skill_id
    if not _inside(source, trash_dir(home)):
        raise AppError(ErrorCode.INVALID_INPUT, "that is not a skill name")
    if not source.is_dir():
        raise AppError(ErrorCode.NOT_FOUND, f"no deleted skill named '{skill_id}'")
    if skill_id in {r.id for r in all_skills(home)}:
        raise AppError(
            ErrorCode.CONFLICT, f"a skill named '{skill_id}' exists now; rename it first"
        )
    yours_dir(home).mkdir(parents=True, exist_ok=True)
    _move(source, yours_dir(home) / skill_id)
