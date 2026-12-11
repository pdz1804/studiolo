"""Agent Specs on disk: System ones ship with the app, Yours live in the vault as YAML (ADR 0006).

System specs are read-only. Yours are written atomically (temp file, then rename) under
`vault/.studiolo/agents`; a deleted one moves to `agents-trash` beside it so Undo can bring it
back. A hand-edited file that does not parse is reported with its error and left untouched.
"""

import logging
import re
import unicodedata
from pathlib import Path

import yaml
from pydantic import ValidationError

from studiolo.contracts.agents import AgentRecord, AgentSpec, Tier
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.storage.paths import StudioloHome
from studiolo.storage.uow import replace_file

log = logging.getLogger(__name__)
SYSTEM_DIR = Path(__file__).resolve().parent.parent / "system" / "agents"
MAX_FILE_BYTES = 64_000


def yours_dir(home: StudioloHome) -> Path:
    """Folder holding the owner's agents."""
    return home.vault_dir / ".studiolo" / "agents"


def trash_dir(home: StudioloHome) -> Path:
    """Folder holding deleted agents of Yours."""
    return home.vault_dir / ".studiolo" / "agents-trash"


def slugify(name: str) -> str:
    """Turn a display name into a spec id (ASCII, lowercase, dashes)."""
    folded = unicodedata.normalize("NFKD", name.replace("đ", "d").replace("Đ", "D"))
    ascii_only = folded.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only).strip("-")[:40].strip("-")
    return slug if slug and slug[0].isalpha() else f"agent-{slug}".strip("-")


def to_yaml(spec: AgentSpec) -> str:
    """Render a spec as the YAML document stored on disk."""
    data = spec.model_dump(exclude_defaults=False)
    dumped: str = yaml.safe_dump(  # pyright: ignore[reportUnknownMemberType]  # stubs are loose
        data, sort_keys=False, allow_unicode=True, width=100
    )
    return dumped


def _read(path: Path, tier: Tier) -> AgentRecord:
    stem = path.stem
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            raise ValueError("the file is larger than 64 KB")
        text = path.read_text(encoding="utf-8")
        loaded = yaml.safe_load(text)
        if not isinstance(loaded, dict):
            raise ValueError("the file is not a YAML mapping")
        spec = AgentSpec.model_validate(loaded)
        if spec.id != stem:
            raise ValueError(f"the id '{spec.id}' must match the file name '{stem}.yaml'")
    except (OSError, ValueError, yaml.YAMLError, ValidationError) as exc:
        log.warning("agent file %s is not usable: %s", path, exc)
        return AgentRecord(id=stem, tier=tier, spec=None, error=_why(exc))
    return AgentRecord(id=spec.id, tier=tier, spec=spec, yaml_text=text)


def _why(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(
            f"{'.'.join(str(p) for p in e['loc']) or 'file'}: {e['msg']}" for e in exc.errors()
        )
    return str(exc)


def _load_dir(directory: Path, tier: Tier) -> list[AgentRecord]:
    if not directory.is_dir():
        return []
    found = [(p, _read(p, tier)) for p in sorted(directory.glob("*.yaml"))]
    # A file that was moved away while the folder was read is gone, not broken.
    return [record for path, record in found if record.spec is not None or path.exists()]


def system_agents() -> list[AgentRecord]:
    """Load the agents that ship with the app."""
    return _load_dir(SYSTEM_DIR, "system")


def your_agents(home: StudioloHome) -> list[AgentRecord]:
    """Load the owner's agents."""
    return _load_dir(yours_dir(home), "yours")


def trashed_agents(home: StudioloHome) -> list[AgentRecord]:
    """Load deleted agents of Yours that can still come back."""
    return _load_dir(trash_dir(home), "yours")


def find(home: StudioloHome, agent_id: str) -> AgentRecord:
    """Look an agent up (Yours first), or raise NOT_FOUND."""
    for record in [*your_agents(home), *system_agents()]:
        if record.id == agent_id:
            return record
    raise AppError(ErrorCode.NOT_FOUND, f"no agent named '{agent_id}'")


def taken_ids(home: StudioloHome) -> set[str]:
    """Every id in use by System, Yours or the trash (a restored agent must not collide)."""
    found = [*system_agents(), *your_agents(home), *trashed_agents(home)]
    return {r.id for r in found}


def free_id(home: StudioloHome, wanted: str) -> str:
    """Return `wanted`, or the first `wanted-2`, `wanted-3`... that nobody uses."""
    used = taken_ids(home)
    if wanted not in used:
        return wanted
    n = 2
    while f"{wanted}-{n}" in used:
        n += 1
    return f"{wanted}-{n}"


def write_yours(home: StudioloHome, spec: AgentSpec) -> None:
    """Write one of Yours atomically."""
    directory = yours_dir(home)
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{spec.id}.yaml"
    temp = directory / f".{spec.id}.yaml.tmp"
    temp.write_text(to_yaml(spec), encoding="utf-8")
    replace_file(temp, target)


def _inside(path: Path, folder: Path) -> bool:
    """Whether `path` resolves to a file directly inside `folder` (no `..`, no symlink out)."""
    return path.resolve().parent == folder.resolve()


def move_to_trash(home: StudioloHome, agent_id: str) -> None:
    """Move one of Yours into the agent trash."""
    source = yours_dir(home) / f"{agent_id}.yaml"
    if not _inside(source, yours_dir(home)):
        raise AppError(ErrorCode.INVALID_INPUT, "that is not an agent id")
    if not source.is_file():
        raise AppError(ErrorCode.NOT_FOUND, f"no agent of yours named '{agent_id}'")
    trash_dir(home).mkdir(parents=True, exist_ok=True)
    replace_file(source, trash_dir(home) / source.name)


def restore_from_trash(home: StudioloHome, agent_id: str) -> None:
    """Bring a deleted agent back, unless a live one took its id."""
    source = trash_dir(home) / f"{agent_id}.yaml"
    if not _inside(source, trash_dir(home)):
        raise AppError(ErrorCode.INVALID_INPUT, "that is not an agent id")
    if not source.is_file():
        raise AppError(ErrorCode.NOT_FOUND, f"no deleted agent named '{agent_id}'")
    if agent_id in {r.id for r in [*system_agents(), *your_agents(home)]}:
        raise AppError(
            ErrorCode.CONFLICT, f"an agent named '{agent_id}' exists now; rename it first"
        )
    yours_dir(home).mkdir(parents=True, exist_ok=True)
    replace_file(source, yours_dir(home) / source.name)
