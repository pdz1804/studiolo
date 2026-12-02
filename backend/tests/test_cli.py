import json
from pathlib import Path

from typer.testing import CliRunner

from studiolo.cli.main import LOOPBACK_HOST, app


def test_export_openapi_writes_valid_json(tmp_path: Path) -> None:
    out = tmp_path / "openapi.json"
    result = CliRunner().invoke(app, ["export-openapi", str(out)])
    assert result.exit_code == 0
    assert "/api/health" in json.loads(out.read_text(encoding="utf-8"))["paths"]


def test_server_binds_loopback_only() -> None:
    assert LOOPBACK_HOST == "127.0.0.1"
