"""`studiolo` console script."""

import json
from pathlib import Path
from typing import Annotated

import typer
import uvicorn

from studiolo.api import create_app

app = typer.Typer(help="Studiolo: local-first private study.", no_args_is_help=True)

# The server is a local tool: it only ever binds to loopback.
LOOPBACK_HOST = "127.0.0.1"


@app.command()
def serve(port: Annotated[int, typer.Option(help="TCP port on 127.0.0.1.")] = 8000) -> None:
    """Run the API server on 127.0.0.1 only."""
    uvicorn.run(create_app(), host=LOOPBACK_HOST, port=port)


@app.command("export-openapi")
def export_openapi(
    out: Annotated[Path, typer.Argument(help="Where to write the OpenAPI JSON.")],
) -> None:
    """Write the OpenAPI document the frontend client is generated from."""
    schema = create_app().openapi()
    out.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    typer.echo(f"wrote {out}")
