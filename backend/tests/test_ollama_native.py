"""Exercise native Ollama requests through a loopback NDJSON server."""

import asyncio
import json
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import PartStartEvent, TextPart
from pydantic_ai.models.openai import OpenAIChatModel
from tests.test_chat_runtime import action, ask, new_thread

from studiolo.agents.profiles import ModelProfile, resolve_model
from studiolo.modules.chat.summary import context_refused


@contextmanager
def server(
    respond: Callable[[int, BaseHTTPRequestHandler], None],
) -> Iterator[tuple[str, list[dict[str, Any]]]]:
    requests: list[dict[str, Any]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            assert self.path == "/proxy/api/chat"
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(body)
            respond(len(requests), self)

        def log_message(self, format: str, *args: object) -> None:
            pass

    http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=http.serve_forever, daemon=True)
    worker.start()
    try:
        yield f"http://127.0.0.1:{http.server_port}/proxy/v1/", requests
    finally:
        http.shutdown()
        http.server_close()
        worker.join(timeout=5)


def write(handler: BaseHTTPRequestHandler, **chunk: Any) -> None:
    handler.wfile.write((json.dumps(chunk) + "\n").encode())
    handler.wfile.flush()


def ndjson(handler: BaseHTTPRequestHandler, status: int = 200) -> None:
    handler.send_response(status)
    handler.send_header("Content-Type", "application/x-ndjson")
    handler.end_headers()


def switches(request: dict[str, Any]) -> None:
    assert request["stream"] is True
    assert request["truncate"] is False and request["shift"] is False
    assert request["options"]["num_ctx"] == 8192


def test_native_stream_is_incremental_and_keeps_tools_and_usage() -> None:
    first_text = threading.Event()

    def respond(n: int, handler: BaseHTTPRequestHandler) -> None:
        ndjson(handler)
        if n == 1:
            write(handler, message={"thinking": "I should use the lookup tool."})
            write(
                handler,
                message={
                    "tool_calls": [{"function": {"name": "lookup", "arguments": {"key": "a"}}}]
                },
            )
        else:
            write(handler, message={"thinking": "Checking."})
            write(handler, message={"content": "First "})
            if not first_text.wait(3):
                write(handler, error="The first frame did not stream.")
                return
            write(handler, message={"content": "second."})
        write(handler, done=True, done_reason="stop", prompt_eval_count=n * 10, eval_count=n)

    async def run(address: str) -> None:
        model = resolve_model(ModelProfile("fast", "ollama", "demo:8b", address), thinking=True)
        agent = Agent(model)

        @agent.tool_plain
        def lookup(key: str) -> str:
            return f"value of {key}"

        async with agent.run_stream_events("Find a") as events:
            async for event in events:
                if isinstance(event, PartStartEvent) and isinstance(event.part, TextPart):
                    assert event.part.content == "First "
                    first_text.set()
        result = events.result
        assert result is not None and result.output == "First second."
        assert result.usage.input_tokens == 30 and result.response.usage.input_tokens == 20

    with server(respond) as (address, requests):
        asyncio.run(run(address))
    assert len(requests) == 2
    for request in requests:
        switches(request)
    assert requests[0]["tools"][0]["function"]["name"] == "lookup"
    assert requests[1]["messages"][-1] == {
        "role": "tool",
        "tool_name": "lookup",
        "content": "value of a",
    }
    assert requests[1]["messages"][-2]["tool_calls"][0]["function"]["arguments"] == {"key": "a"}
    assert requests[1]["messages"][-2]["thinking"] == "I should use the lookup tool."


@pytest.mark.parametrize(
    ("status", "error"),
    [
        (200, "prompt too long for this model's context window"),
        (400, "prompt too long for this model's context window"),
        (400, "the prompt is longer than the context length currently available to the model"),
    ],
)
def test_native_context_refusal_surfaces_before_text(status: int, error: str) -> None:
    def respond(_n: int, handler: BaseHTTPRequestHandler) -> None:
        ndjson(handler, status)
        write(handler, error=error)

    with server(respond) as (address, requests):
        model = resolve_model(ModelProfile("fast", "ollama", "demo", address), thinking=True)
        with pytest.raises(ModelHTTPError) as caught:
            asyncio.run(Agent(model).run("A long prompt"))
    assert context_refused(caught.value)
    switches(requests[0])


def test_compaction_uses_native_ollama_at_the_same_window(client: TestClient) -> None:
    def respond(n: int, handler: BaseHTTPRequestHandler) -> None:
        ndjson(handler)
        write(handler, message={"content": "An answer." if n == 1 else "A summary."})
        write(handler, done=True, prompt_eval_count=5800 if n == 1 else 100, eval_count=3)

    with server(respond) as (address, requests):
        action(client, "profiles.save", {
            "name": "fast", "provider": "ollama", "model": "demo", "base_url": address,
        })  # fmt: skip
        chat = new_thread(client)
        out = ask(client, chat, "Please answer.")
        assert not any(isinstance(f, dict) and f["type"] == "error" for f in out)
    assert len(requests) == 2
    for request in requests:
        switches(request)
    assert "Summarize the earlier chat" in str(requests[1]["messages"])
    assert not requests[1].get("tools")


def test_other_compatible_addresses_still_use_chat_completions() -> None:
    profile = ModelProfile("fast", "openai_compatible", "demo", "http://127.0.0.1:11434/v1")
    assert type(resolve_model(profile, thinking=True)) is OpenAIChatModel
