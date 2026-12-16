"""Chat routes that carry more than one JSON value: the answer stream and the files' bytes.

Not registry actions: an action takes and returns one value, while these take or return a stream.
The agent still goes through the registry for everything it does (tools call `invoke`), and listing
or removing a file is an action.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request
from starlette.responses import FileResponse, Response

from studiolo.contracts.chat import ChatFile
from studiolo.kernel import Kernel
from studiolo.modules.chat import files
from studiolo.modules.chat.stream import chat_response

router = APIRouter(tags=["chat"])
# A file came from outside: the browser saves it, never guesses its type, never runs it here.
DOWNLOAD_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Cache-Control": "no-store",
}


@router.post("/chat/{thread_id}/stream", include_in_schema=False)
async def stream_chat(
    thread_id: UUID,
    request: Request,
    agent: Annotated[str | None, Query(max_length=48)] = None,
    skill: Annotated[str | None, Query(max_length=48)] = None,
) -> Response:
    """Run the thread's agent (or the `@agent` the owner picked) and stream the answer."""
    kernel: Kernel = request.app.state.kernel
    return await chat_response(request, kernel, thread_id, agent, skill)


@router.post("/chat/{thread_id}/files", include_in_schema=False, status_code=201)
async def upload_file(
    thread_id: UUID,
    request: Request,
    name: Annotated[str, Query(max_length=1000)],
) -> ChatFile:
    """Attach a file to a chat. The request body is the file itself."""
    kernel: Kernel = request.app.state.kernel
    return await files.upload(kernel, thread_id, name, request.stream())


@router.get("/chat/{thread_id}/files/{file_id}", include_in_schema=False)
def download_file(thread_id: UUID, file_id: UUID, request: Request) -> FileResponse:
    """Hand back one of the chat's files as a download."""
    kernel: Kernel = request.app.state.kernel
    file, path = files.open_file(kernel, thread_id, file_id)
    return FileResponse(
        path,
        media_type=file.media_type,
        filename=file.name,
        content_disposition_type="attachment",
        headers=DOWNLOAD_HEADERS,
    )
