"""Library routes that carry file bytes: importing Markdown files from the folder chooser."""

from typing import Annotated

from fastapi import APIRouter, Query, Request

from studiolo.contracts.library import (
    ImportFile,
    ImportInput,
    ImportOutput,
    ImportProblem,
    ImportProblemReason,
)
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.modules.library import importer

router = APIRouter(tags=["library"])


def _refused(path: str, reason: ImportProblemReason) -> ImportOutput:
    return ImportOutput(
        imported=[], skipped=0, problems=[ImportProblem(path=path[:1000], reason=reason)]
    )


@router.post("/library/import", include_in_schema=False)
async def import_file(
    request: Request,
    path: Annotated[str, Query(max_length=1000)],
) -> ImportOutput:
    """Import one Markdown file from the browser's folder chooser; the body is the file's bytes."""
    rel = importer.normalize_path(path)
    if rel is None:
        return _refused(path, "invalid_path")
    if not importer.is_markdown(rel):
        return _refused(rel, "not_markdown")
    chunks = bytearray()
    async for chunk in request.stream():
        chunks.extend(chunk)
        if len(chunks) > importer.MAX_IMPORT_BYTES:
            return _refused(rel, "too_large")
    try:
        content = bytes(chunks).decode("utf-8-sig")
    except UnicodeDecodeError:
        return _refused(rel, "not_utf8")
    kernel: Kernel = request.app.state.kernel
    payload = ImportInput(files=[ImportFile(path=rel, content=content)])
    result = invoke(
        kernel, "library.import", payload, CallerContext(surface=Surface.UI, actor="user")
    )
    assert result.output is not None  # the UI surface is never gated
    assert isinstance(result.output, ImportOutput)
    return result.output
