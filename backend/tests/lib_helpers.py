"""Helpers for the Library, capture and agent tests: action calls, a local site, scripted models."""

import asyncio
import re
import threading
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, ClassVar

from pydantic import BaseModel
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ThinkingPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import (
    AgentInfo,
    DeltaThinkingCalls,
    DeltaThinkingPart,
    DeltaToolCall,
    DeltaToolCalls,
    FunctionModel,
)

from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke

ARTICLE_TITLE = "Học tiếng Việt qua đường phố Sài Gòn"
ARTICLE_HTML = """<!doctype html><html lang="vi"><head><meta charset="utf-8">
<title>Học tiếng Việt qua đường phố Sài Gòn</title>
<meta name="author" content="Lan Anh"></head><body>
<nav><a href="/">Trang chủ</a> <a href="/about">Giới thiệu</a></nav>
<article><h1>Học tiếng Việt qua đường phố Sài Gòn</h1>
<p>Đường phố Sài Gòn là một lớp học mở. Mỗi biển hiệu, mỗi tiếng rao và mỗi cuộc trò chuyện
bên quán cà phê đều dạy người học cách người bản xứ thật sự nói chuyện hằng ngày.</p>
<p>Bước đầu tiên là nghe thật nhiều. Hãy ngồi ở một quán nhỏ, gọi một ly cà phê sữa đá và lắng
nghe nhịp điệu của thanh điệu: ngang, huyền, sắc, hỏi, ngã và nặng.</p>
<p>Bước thứ hai là nói to những gì bạn thấy. Đọc biển hiệu, đọc thực đơn, hỏi giá. Sai cũng
không sao, vì người bán hàng ở đây rất kiên nhẫn và thường sửa giúp bạn.</p>
<p>Cuối cùng, hãy ghi chép. Một cuốn sổ nhỏ với những từ mới mỗi ngày sẽ giúp trí nhớ bền hơn
nhiều so với việc chỉ ngồi đọc sách giáo khoa trong phòng.</p></article>
<footer>Bản quyền thuộc về nhóm Sài Gòn Ký.</footer></body></html>"""


def call(
    kernel: Kernel,
    name: str,
    payload: object | None = None,
    *,
    surface: Surface = Surface.UI,
    tainted: bool = False,
    actor: str = "user",
) -> Any:  # the output model is whatever the action declares
    """Invoke an action and return its output (raises AppError exactly as a surface would see)."""
    caller = CallerContext(surface=surface, actor=actor, tainted=tainted)
    result = invoke(kernel, name, payload if payload is not None else {}, caller)
    assert result.approval is None, f"{name} was held for approval"
    assert result.output is not None
    return result.output


def dump(model: BaseModel) -> dict[str, Any]:
    """JSON-compatible dict of an output."""
    return model.model_dump(mode="json")


class _Handler(BaseHTTPRequestHandler):
    pages: ClassVar[dict[str, tuple[str, bytes]]] = {}

    def do_GET(self) -> None:
        content_type, body = self.pages.get(self.path, ("text/plain", b"not found"))
        self.send_response(200 if self.path in self.pages else 404)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


@contextmanager
def local_site(pages: dict[str, tuple[str, bytes]]) -> Iterator[str]:
    """Serve `pages` ({path: (content type, body)}) on a free loopback port; yields the base URL."""
    handler = type("Handler", (_Handler,), {"pages": pages})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def scripted_model(
    on_request: Callable[[list[ModelMessage], int], ModelResponse],
) -> FunctionModel:
    """A FunctionModel whose n-th request (counted from 1) is answered by `on_request`."""
    calls = {"n": 0}

    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        calls["n"] += 1
        return on_request(messages, calls["n"])

    return FunctionModel(respond)


def draft_then_done(
    title: str = "Học tiếng Việt ở Sài Gòn",
    claims: list[dict[str, str]] | None = None,
) -> FunctionModel:
    """Model that calls library_draft once, then ends with a short sentence."""

    def respond(messages: list[ModelMessage], n: int) -> ModelResponse:
        returned = any(
            isinstance(part, ToolReturnPart) for m in messages for part in getattr(m, "parts", [])
        )
        if returned:
            return ModelResponse(parts=[TextPart("Done.")])
        args: dict[str, object] = {
            "title": title,
            "body": "# Summary\n\nNghe, nói và ghi chép mỗi ngày.\n\n## Key ideas\n- Nghe nhiều",
            "tags": ["Tiếng Việt", "#learning"],
        }
        if claims is not None:
            args["claims"] = claims
        return ModelResponse(parts=[ToolCallPart("library_draft", args)])

    return scripted_model(respond)


def streaming_model(
    respond: Callable[[list[ModelMessage], AgentInfo], ModelResponse], delay: float = 0.0
) -> FunctionModel:
    """A FunctionModel that streams `respond`'s answer word by word, or as tool calls.

    `delay` pauses between words (of text and of thinking) so a browser test can watch it grow.

    Chat runs always use the streaming path, so scripted chat models must be streamable.
    """

    async def stream(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls | DeltaThinkingCalls]:
        response = respond(messages, info)
        for index, part in enumerate(response.parts):
            if isinstance(part, ThinkingPart):
                for chunk in re.findall(r"\S+\s*", part.content):
                    if delay:
                        await asyncio.sleep(delay)
                    yield {index: DeltaThinkingPart(content=chunk)}
            elif isinstance(part, TextPart):
                for chunk in re.findall(r"\S+\s*", part.content):
                    if delay:
                        await asyncio.sleep(delay)
                    yield chunk
            elif isinstance(part, ToolCallPart):
                yield {
                    index: DeltaToolCall(
                        name=part.tool_name,
                        json_args=part.args_as_json_str(),
                        tool_call_id=part.tool_call_id,
                    )
                }

    return FunctionModel(respond, stream_function=stream)
