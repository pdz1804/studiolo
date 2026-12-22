"""Connect info: the command for the installed app or a source checkout, and a non-default home."""

import sys
from pathlib import Path

from studiolo.contracts.permissions import Surface
from studiolo.contracts.system import ConnectInfoOutput
from studiolo.kernel import CallerContext, Kernel, invoke

UI = CallerContext(surface=Surface.UI)
BACKEND = Path(__file__).resolve().parents[1]


def _connect(kernel: Kernel) -> ConnectInfoOutput:
    out = invoke(kernel, "system.connect.info", {}, UI).output
    assert isinstance(out, ConnectInfoOutput)
    return out


def test_frozen_install_reports_its_executable_and_default_home(
    kernel: Kernel, monkeypatch, tmp_path: Path
) -> None:
    exe = tmp_path / "Program Files" / "Studiolo" / "studiolo.exe"
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(exe))
    monkeypatch.setattr(
        "studiolo.kernel.system_actions.user_data_dir", lambda *_a, **_k: str(kernel.home.root)
    )
    info = _connect(kernel)
    assert info.install == "frozen"
    assert info.command == str(exe.resolve())
    assert info.argv == [str(exe.resolve())]
    assert info.data_dir is None


def test_source_checkout_reports_uv_command_and_non_default_home(
    kernel: Kernel, monkeypatch, tmp_path: Path
) -> None:
    monkeypatch.delattr(sys, "frozen", raising=False)
    monkeypatch.setattr(
        "studiolo.kernel.system_actions.user_data_dir",
        lambda *_a, **_k: str(tmp_path / "os-default"),
    )
    info = _connect(kernel)
    assert info.install == "source"
    assert info.argv == ["uv", "run", "--project", str(BACKEND), "studiolo"]
    assert info.command == f"uv run --project {BACKEND} studiolo"
    assert info.data_dir == str(kernel.home.root)
