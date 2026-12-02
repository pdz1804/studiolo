import tomllib
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
MODULES_DIR = BACKEND / "src" / "studiolo" / "modules"


def test_every_module_package_is_in_the_independence_contract() -> None:
    config = tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))
    contracts = config["tool"]["importlinter"]["contracts"]
    (independence,) = [c for c in contracts if c["type"] == "independence"]
    listed = {m.removeprefix("studiolo.modules.") for m in independence["modules"]}
    on_disk = {p.name for p in MODULES_DIR.iterdir() if (p / "__init__.py").is_file()}
    assert on_disk == listed, f"modules on disk {sorted(on_disk)} vs contract {sorted(listed)}"
