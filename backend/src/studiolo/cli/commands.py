"""Scripting commands over the Action Registry: notes, approvals and the MCP server.

The CLI is a human surface: its writes run directly (no approval) but still go through the
kernel's invoke path, so notes reach the vault only via the write service.
"""

import contextlib
import json
from collections.abc import Generator
from pathlib import Path
from typing import Annotated, Any, cast
from uuid import UUID

import anyio
import typer
from pydantic import BaseModel

from studiolo.api.app import default_registry
from studiolo.contracts.approvals import ApprovalDecideOutput, ApprovalsListOutput
from studiolo.contracts.errors import AppError
from studiolo.contracts.library import (
    CollectionsListOutput,
    ImportOutput,
    NoteDetail,
    NotesListOutput,
    SearchQueryOutput,
)
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.kernel.transport_security import new_token, write_token_file
from studiolo.mcp import build_server, mcp_tools, run_http, run_stdio
from studiolo.modules.library import importer
from studiolo.storage.paths import StudioloHome

JsonOption = Annotated[bool, typer.Option("--json", help="Print machine-readable JSON.")]
DEFAULT_MCP_PORT = 8765
AGENT_ACTOR = "cli-agent"

note_app = typer.Typer(help="Add, list and search notes.", no_args_is_help=True)
approvals_app = typer.Typer(help="Review what outside agents asked to do.", no_args_is_help=True)
agent_app = typer.Typer(
    help="MCP tools for outside coding agents; writes wait for the owner's approval.",
    no_args_is_help=True,
)


@contextlib.contextmanager
def _kernel() -> Generator[Kernel]:
    kernel = Kernel(StudioloHome.resolve(), default_registry())
    try:
        yield kernel
    finally:
        kernel.close()


def _call(kernel: Kernel, name: str, payload: object) -> BaseModel:
    """Run an action as the CLI user; a failure ends the command with exit code 1."""
    try:
        result = invoke(kernel, name, payload, CallerContext(surface=Surface.CLI, actor="cli"))
    except AppError as exc:
        typer.echo(f"{exc.code.value}: {exc.message}", err=True)
        raise typer.Exit(1) from exc
    assert result.output is not None  # the CLI is never gated
    return result.output


def _emit_json(data: object) -> None:
    typer.echo(json.dumps(data, indent=2, ensure_ascii=False))


def _resolve_collection(kernel: Kernel, ref: str) -> UUID:
    """Accept a collection id or its (case-insensitive) name."""
    listing = _call(kernel, "library.collections.list", {})
    assert isinstance(listing, CollectionsListOutput)
    for collection in listing.collections:
        if str(collection.id) == ref or collection.name.casefold() == ref.casefold():
            return collection.id
    typer.echo(f"no collection named {ref!r}", err=True)
    raise typer.Exit(1)


@note_app.command("add")
def note_add(
    title: Annotated[str, typer.Option(help="Note title.")],
    body: Annotated[str, typer.Option(help="Markdown body; '-' reads stdin.")] = "",
    collection: Annotated[str | None, typer.Option(help="Collection name or id.")] = None,
    tag: Annotated[list[str] | None, typer.Option(help="Tag; repeat for several.")] = None,
    as_json: JsonOption = False,
) -> None:
    """Write a new note into the vault."""
    if body == "-":
        body = typer.get_text_stream("stdin").read()
    with _kernel() as kernel:
        payload: dict[str, Any] = {"title": title, "body": body, "tags": tag or []}
        if collection is not None:
            payload["collection_id"] = str(_resolve_collection(kernel, collection))
        note = _call(kernel, "library.notes.create", payload)
    assert isinstance(note, NoteDetail)
    if as_json:
        _emit_json(note.model_dump(mode="json"))
    else:
        typer.echo(f"added {note.id}  {note.title}  ({note.path})")


@note_app.command("list")
def note_list(
    collection: Annotated[str | None, typer.Option(help="Collection name or id.")] = None,
    tag: Annotated[str | None, typer.Option(help="Only notes with this tag.")] = None,
    limit: Annotated[int, typer.Option(min=1, max=200)] = 50,
    as_json: JsonOption = False,
) -> None:
    """List notes, newest first."""
    with _kernel() as kernel:
        payload: dict[str, Any] = {"limit": limit, "tag": tag}
        if collection is not None:
            payload["collection_id"] = str(_resolve_collection(kernel, collection))
        listing = _call(kernel, "library.notes.list", payload)
    assert isinstance(listing, NotesListOutput)
    if as_json:
        _emit_json(listing.model_dump(mode="json"))
        return
    for note in listing.notes:
        typer.echo(f"{note.id}  {note.title}")
    typer.echo(f"{len(listing.notes)} of {listing.total} notes")


@note_app.command("search")
def note_search(
    query: Annotated[str, typer.Argument(help="Words to look for.")],
    limit: Annotated[int, typer.Option(min=1, max=100)] = 20,
    as_json: JsonOption = False,
) -> None:
    """Search notes (keyword, plus semantic when an embedding model is configured)."""
    with _kernel() as kernel:
        found = _call(kernel, "search.query", {"q": query, "limit": limit})
    assert isinstance(found, SearchQueryOutput)
    if as_json:
        _emit_json(found.model_dump(mode="json"))
        return
    for hit in found.hits:
        typer.echo(f"{hit.note_id}  {hit.title}  [{hit.origin}]")
    typer.echo(f"{len(found.hits)} hits ({found.mode})")


def import_folder(
    folder: Annotated[Path, typer.Argument(help="Folder of Markdown notes to read.")],
    as_json: JsonOption = False,
) -> None:
    """Import a folder of Markdown notes; the source folder is never changed."""
    try:
        files, read_problems = importer.read_folder(folder)
    except AppError as exc:
        typer.echo(f"{exc.code.value}: {exc.message}", err=True)
        raise typer.Exit(1) from exc
    with _kernel() as kernel:
        payload = {"files": [file.model_dump() for file in files]}
        output = _call(kernel, "library.import", payload)
    assert isinstance(output, ImportOutput)
    merged = ImportOutput(
        imported=output.imported,
        skipped=output.skipped,
        problems=read_problems + output.problems,
    )
    if as_json:
        _emit_json(merged.model_dump(mode="json"))
        return
    typer.echo(f"imported {len(merged.imported)} notes, skipped {merged.skipped} duplicates")
    for problem in merged.problems:
        typer.echo(f"  {problem.path}: {problem.reason}", err=True)


@approvals_app.command("list")
def approvals_list(
    status: Annotated[str | None, typer.Option(help="pending, approved or denied.")] = "pending",
    as_json: JsonOption = False,
) -> None:
    """List approval requests (pending by default)."""
    with _kernel() as kernel:
        listing = _call(kernel, "approvals.list", {"status": status})
    assert isinstance(listing, ApprovalsListOutput)
    if as_json:
        _emit_json(listing.model_dump(mode="json"))
        return
    for item in listing.approvals:
        typer.echo(f"{item.id}  {item.status.value}  {item.action}  from {item.actor}")
    typer.echo(f"{len(listing.approvals)} approvals")


def _decide(approval_id: UUID, decision: str, reason: str | None, as_json: bool) -> None:
    with _kernel() as kernel:
        outcome = _call(
            kernel,
            "approvals.decide",
            {"approval_id": str(approval_id), "decision": decision, "reason": reason},
        )
    assert isinstance(outcome, ApprovalDecideOutput)
    if as_json:
        _emit_json(outcome.model_dump(mode="json"))
    else:
        typer.echo(f"{outcome.status.value}: {outcome.approval_id}")


@approvals_app.command("approve")
def approvals_approve(approval_id: UUID, as_json: JsonOption = False) -> None:
    """Approve a pending request; the held action runs exactly once."""
    _decide(approval_id, "approve", None, as_json)


@approvals_app.command("reject")
def approvals_reject(
    approval_id: UUID,
    reason: Annotated[str | None, typer.Option(help="Why it was refused.")] = None,
    as_json: JsonOption = False,
) -> None:
    """Reject a pending request; nothing runs."""
    _decide(approval_id, "deny", reason, as_json)


@agent_app.command("tools")
def agent_tools() -> None:
    """List the MCP tools as JSON. Writes wait for the owner's approval in Studiolo."""
    with _kernel() as kernel:
        tools = [tool.model_dump(mode="json") for tool in mcp_tools(kernel)]
    _emit_json(tools)


@agent_app.command("call")
def agent_call(
    tool: Annotated[str, typer.Argument(help="MCP tool name, e.g. search.query.")],
    input_json: Annotated[str, typer.Option("--input", help="JSON object input.")] = "{}",
) -> None:
    """Call one MCP tool as an outside agent. Writes wait for the owner's approval in Studiolo."""
    try:
        data: object = json.loads(input_json)
    except json.JSONDecodeError as exc:
        typer.echo(f"input is not valid JSON: {exc}", err=True)
        raise typer.Exit(2) from exc
    if not isinstance(data, dict):
        typer.echo("input must be a JSON object", err=True)
        raise typer.Exit(2)
    payload = cast("dict[str, Any]", data)
    with _kernel() as kernel:
        try:
            result = invoke(
                kernel,
                tool,
                payload,
                CallerContext(surface=Surface.MCP, actor=AGENT_ACTOR),
            )
        except AppError as exc:
            typer.echo(f"{exc.code.value}: {exc.message}", err=True)
            raise typer.Exit(1) from exc
    shown = result.output or result.approval
    _emit_json(shown.model_dump(mode="json") if shown is not None else {})


def mcp_command(
    http: Annotated[bool, typer.Option("--http", help="Serve Streamable HTTP, not stdio.")] = False,
    port: Annotated[int, typer.Option(help="Port on 127.0.0.1 (with --http).")] = DEFAULT_MCP_PORT,
) -> None:
    """Run the MCP server: stdio by default, loopback Streamable HTTP with --http."""
    home = StudioloHome.resolve()
    with _kernel() as kernel:
        server = build_server(kernel)
        if not http:
            # stdout carries the protocol; everything human-readable goes to stderr.
            anyio.run(run_stdio, server)
            return
        token = new_token()
        token_path = mcp_token_path(home, port)

        def publish() -> None:
            # Runs once the port is bound, so a failed start never leaves a token behind.
            write_token_file(token_path, token)
            typer.echo(
                f"MCP on http://127.0.0.1:{port}/mcp  (send 'Authorization: Bearer <token>'; "
                f"token in {token_path})",
                err=True,
            )

        try:
            run_http(server, token, port, publish)
        except OSError as exc:
            typer.echo(f"cannot listen on 127.0.0.1:{port}: {exc}", err=True)
            raise typer.Exit(1) from exc
        finally:
            _remove_if_ours(token_path, token)


def mcp_token_path(home: StudioloHome, port: int) -> Path:
    """Token file for one MCP HTTP port, so two servers never overwrite each other's token."""
    return home.root / f"mcp-{port}.token"


def _remove_if_ours(path: Path, token: str) -> None:
    """Delete the token file only when it still holds this launch's token."""
    with contextlib.suppress(OSError):
        if path.read_text(encoding="utf-8") == token:
            path.unlink()
