"""`POST /api/chat/{thread_id}/stream`: one chat turn as a real Server-Sent Events stream.

Not a registry action: an action returns one value, this returns a live event stream. It still
goes through the same registry for everything the agent does (tools call `invoke`).
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request
from starlette.responses import Response

from studiolo.kernel import Kernel
from studiolo.modules.chat.stream import chat_response

router = APIRouter(tags=["chat"])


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
