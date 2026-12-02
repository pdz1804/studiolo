"""`GET /api/events`: the events table as Server-Sent Events with `Last-Event-ID` resume.

No GZip middleware is installed anywhere, and the response carries `X-Accel-Buffering: no`,
so frames reach the browser as they are produced.
"""

import asyncio
import contextlib
import json
import time
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.kernel import Event, Kernel

router = APIRouter(tags=["events"])
# Poll fallback covers writers in other processes (the CLI); in-process publishes wake us at once.
POLL_SECONDS = 1.0
HEARTBEAT_SECONDS = 15.0


def frame(event: Event) -> str:
    """Format one event as an SSE frame (`id:`, `event:`, `data:` and a blank line)."""
    data = json.dumps(event.model_dump(mode="json"), ensure_ascii=False)
    return f"id: {event.id}\nevent: {event.topic}\ndata: {data}\n\n"


def parse_cursor(value: str | None, name: str) -> int | None:
    """Parse a non-negative event id from a header or query value; None when absent."""
    if value is None or value == "":
        return None
    try:
        parsed = int(value)
    except ValueError:
        parsed = -1
    if parsed < 0:
        raise AppError(ErrorCode.INVALID_INPUT, f"{name} must be a non-negative integer")
    return parsed


async def event_stream(request: Request, kernel: Kernel, last_id: int) -> AsyncIterator[str]:
    """Yield frames after `last_id` as they appear, with heartbeat comments while idle."""
    loop = asyncio.get_running_loop()
    wake = asyncio.Event()

    def on_event(_: Event) -> None:
        loop.call_soon_threadsafe(wake.set)

    unsubscribe = kernel.bus.subscribe(on_event)
    try:
        yield "retry: 2000\n\n"
        last_sent = time.monotonic()
        while True:
            events = await run_in_threadpool(kernel.bus.fetch_after, last_id)
            for event in events:
                yield frame(event)
                last_id = event.id
                last_sent = time.monotonic()
            if events:
                continue
            if await request.is_disconnected():
                return
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(wake.wait(), timeout=POLL_SECONDS)
            wake.clear()
            if time.monotonic() - last_sent >= HEARTBEAT_SECONDS:
                yield ": heartbeat\n\n"
                last_sent = time.monotonic()
    finally:
        unsubscribe()


@router.get(
    "/events",
    operation_id="streamEvents",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
)
async def stream_events(
    request: Request,
    last_event_id: Annotated[str | None, Header(alias="Last-Event-ID")] = None,
    since: Annotated[
        str | None, Query(description="Replay events after this id (0 = all).")
    ] = None,
) -> StreamingResponse:
    """Stream durable events.

    Resume with `Last-Event-ID` (header) or `since` (query). With neither, the stream starts at
    the newest event, so a fresh page never replays history.
    """
    kernel: Kernel = request.app.state.kernel
    cursor = parse_cursor(last_event_id, "Last-Event-ID")
    if cursor is None:
        cursor = parse_cursor(since, "since")
    if cursor is None:
        cursor = await run_in_threadpool(kernel.bus.latest_id)
    return StreamingResponse(
        event_stream(request, kernel, cursor),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
