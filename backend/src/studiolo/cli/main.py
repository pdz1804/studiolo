"""`studiolo` console script."""

import io
import json
import sys
import threading
from pathlib import Path
from typing import Annotated, BinaryIO

import typer
import uvicorn

from studiolo.agents.profiles import PROVIDERS, store_api_key
from studiolo.api import create_app
from studiolo.api.app import default_registry
from studiolo.api.static import DESKTOP_CSP, default_static_dir
from studiolo.cli.bundle_checks import run_bundle_checks
from studiolo.cli.commands import (
    agent_app,
    approvals_app,
    import_folder,
    mcp_command,
    note_app,
)
from studiolo.contracts.capture import CaptureSubmitOutput
from studiolo.contracts.errors import AppError
from studiolo.contracts.notes import ReindexReport
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.modules.capture.fetch import HttpFetcher
from studiolo.modules.capture.pipeline import CapturePipeline
from studiolo.storage.doctor import run_checks
from studiolo.storage.local_model import ModelDownloader, model_dir
from studiolo.storage.migrate import backup_database
from studiolo.storage.paths import StudioloHome

app = typer.Typer(help="Studiolo: local-first private study.", no_args_is_help=True)

# The server is a local tool: it only ever binds to loopback.
LOOPBACK_HOST = "127.0.0.1"

app.add_typer(note_app, name="note")
app.add_typer(approvals_app, name="approvals")
app.add_typer(agent_app, name="agent")
app.command("import")(import_folder)
app.command("mcp")(mcp_command)


@app.callback()
def _utf8_pipes() -> None:
    """Studiolo: local-first private study."""
    # Windows gives a pipe the old system code page, which cannot hold Vietnamese. A real console
    # already speaks Unicode, and programs that read our JSON expect UTF-8.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper) and not stream.isatty():
            stream.reconfigure(encoding="utf-8")


def exit_when_stdin_closes(server: uvicorn.Server, stream: BinaryIO) -> None:
    """Block until `stream` reaches EOF, then ask `server` to shut down gracefully.

    The desktop shell keeps the sidecar's stdin pipe open; when the shell exits or crashes the pipe
    closes, so the server leaves through its normal lifespan cleanup instead of being killed.
    """
    while stream.read(4096):
        pass
    server.should_exit = True


@app.command()
def serve(
    port: Annotated[int, typer.Option(help="TCP port on 127.0.0.1.")] = 8000,
    desktop: Annotated[
        bool, typer.Option(help="Desktop sidecar: shut down when stdin closes (parent gone).")
    ] = False,
    model_download: Annotated[
        bool, typer.Option(help="Fetch the small model that finds tools (about 120 MB, once).")
    ] = True,
) -> None:
    """Run the API server on 127.0.0.1 only."""
    static_dir = default_static_dir()
    if not (static_dir / "index.html").is_file():
        typer.echo(f"no built frontend at {static_dir} yet (run `pnpm build`)", err=True)
    application = create_app(
        serve_port=port,
        static_dir=static_dir,
        content_security_policy=DESKTOP_CSP if desktop else None,
    )
    if model_download:  # in the background: chat works without the model until it is there
        ModelDownloader(model_dir(StudioloHome.resolve())).start()
    if not desktop:
        uvicorn.run(application, host=LOOPBACK_HOST, port=port)
        return
    server = uvicorn.Server(uvicorn.Config(application, host=LOOPBACK_HOST, port=port))
    threading.Thread(
        target=exit_when_stdin_closes, args=(server, sys.stdin.buffer), daemon=True
    ).start()
    server.run()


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
    for moved in report.reassigned:
        typer.echo(f"  new id for copy: {moved.path} ({moved.old_id} -> {moved.new_id})")


@app.command()
def doctor() -> None:
    """Check the installed files, database, migrations, vault and vector-search support."""
    checks = run_bundle_checks(StudioloHome.resolve()) + run_checks(StudioloHome.resolve())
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


@app.command()
def action(
    name: Annotated[str, typer.Argument(help="Action name, e.g. library.notes.list.")],
    payload: Annotated[str, typer.Argument(help="JSON input.")] = "{}",
) -> None:
    """Run any action exposed on the CLI surface and print its JSON result."""
    try:
        data: object = json.loads(payload)
    except json.JSONDecodeError as exc:
        typer.echo(f"payload is not valid JSON: {exc}", err=True)
        raise typer.Exit(2) from exc
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    try:
        result = invoke(kernel, name, data, CallerContext(surface=Surface.CLI, actor="cli"))
    except AppError as exc:
        typer.echo(f"{exc.code.value}: {exc.message}", err=True)
        raise typer.Exit(1) from exc
    finally:
        kernel.close()
    shown = result.output or result.approval
    typer.echo(shown.model_dump_json(indent=2) if shown is not None else "{}")


@app.command()
def capture(url: Annotated[str, typer.Argument(help="http(s) page to capture.")]) -> None:
    """Capture a page and run the Distiller inline; the draft waits in the review inbox."""
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    caller = CallerContext(surface=Surface.CLI, actor="cli")
    try:
        queued = invoke(kernel, "capture.submit", {"url": url}, caller).output
        assert isinstance(queued, CaptureSubmitOutput)
        status = CapturePipeline(kernel, HttpFetcher()).process(queued.snapshot_id)
    except AppError as exc:
        typer.echo(f"capture failed: {exc.message}", err=True)
        raise typer.Exit(1) from exc
    finally:
        kernel.close()
    typer.echo(f"capture {status.status}: {status.title or status.url}")
    if status.error:
        typer.echo(f"  error: {status.error}", err=True)
    for draft in status.draft_ids:
        typer.echo(f"  draft waiting for review: {draft}")
    if status.status != "fetched" or not status.draft_ids:
        raise typer.Exit(1)


@app.command("set-key")
def set_key(
    provider: Annotated[str, typer.Argument(help="Provider name: openai or anthropic.")],
) -> None:
    """Store a provider API key in the OS keychain (prompted, never echoed)."""
    if provider not in PROVIDERS:
        typer.echo(f"provider must be one of: {', '.join(PROVIDERS)}", err=True)
        raise typer.Exit(2)
    key = typer.prompt(f"{provider} API key", hide_input=True).strip()
    if not key:
        typer.echo("empty key; nothing stored", err=True)
        raise typer.Exit(2)
    try:
        store_api_key(provider, key)
    except AppError as exc:
        typer.echo(exc.message, err=True)
        raise typer.Exit(1) from exc
    typer.echo(f"stored the {provider} key in the OS keychain")
