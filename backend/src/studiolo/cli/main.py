"""`studiolo` console script."""

import json
from pathlib import Path
from typing import Annotated

import typer
import uvicorn

from studiolo.api import create_app
from studiolo.api.app import default_registry
from studiolo.contracts.errors import AppError
from studiolo.contracts.notes import ReindexReport
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.storage.doctor import run_checks
from studiolo.storage.migrate import backup_database
from studiolo.storage.paths import StudioloHome

app = typer.Typer(help="Studiolo: local-first private study.", no_args_is_help=True)

# The server is a local tool: it only ever binds to loopback.
LOOPBACK_HOST = "127.0.0.1"


@app.command()
def serve(port: Annotated[int, typer.Option(help="TCP port on 127.0.0.1.")] = 8000) -> None:
    """Run the API server on 127.0.0.1 only."""
    uvicorn.run(create_app(serve_port=port), host=LOOPBACK_HOST, port=port)


@app.command("export-openapi")
def export_openapi(
    out: Annotated[Path, typer.Argument(help="Where to write the OpenAPI JSON.")],
) -> None:
    """Write the OpenAPI document the frontend client is generated from."""
    schema = create_app().openapi()
    out.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    typer.echo(f"wrote {out}")


@app.command()
def reindex(
    force: Annotated[
        bool, typer.Option("--force", help="Allow emptying or mostly emptying the index.")
    ] = False,
) -> None:
    """Rebuild the notes index from the vault files."""
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    caller = CallerContext(surface=Surface.CLI, actor="cli")
    try:
        result = invoke(kernel, "vault.reindex", {"force": force}, caller)
    except AppError as exc:
        typer.echo(f"reindex failed: {exc.message}", err=True)
        raise typer.Exit(1) from exc
    finally:
        kernel.close()
    report = result.output
    assert isinstance(report, ReindexReport)
    typer.echo(
        f"added {report.added}, updated {report.updated}, unchanged {report.unchanged}, "
        f"removed {report.removed}, skipped {len(report.skipped)}"
    )
    for path in report.skipped:
        typer.echo(f"  skipped: {path}")


@app.command()
def doctor() -> None:
    """Check the database, migrations, vault and vector-search support."""
    checks = run_checks(StudioloHome.resolve())
    for check in checks:
        typer.echo(f"[{check.level:>4}] {check.name}: {check.detail}")
    if any(check.level == "fail" for check in checks):
        raise typer.Exit(1)


@app.command()
def backup() -> None:
    """Copy the database into the backups directory."""
    home = StudioloHome.resolve()
    if not home.db_path.is_file():
        typer.echo("nothing to back up: no database yet", err=True)
        raise typer.Exit(1)
    typer.echo(f"wrote {backup_database(home.db_path, home.backups_dir, 'manual')}")
