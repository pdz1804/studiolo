"""Ollama's native chat transport, with an explicit context and incremental NDJSON."""

import json
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, cast

import httpx
from pydantic_ai import RunContext
from pydantic_ai.exceptions import ModelHTTPError, UnexpectedModelBehavior
from pydantic_ai.messages import ModelMessage, ModelResponse, ModelResponseStreamEvent
from pydantic_ai.models import ModelRequestParameters, StreamedResponse, check_allow_model_requests
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.profiles import merge_profile
from pydantic_ai.profiles.openai import OpenAIModelProfile
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.settings import ModelSettings
from pydantic_ai.usage import RequestUsage


def _native_message(mapped: dict[str, Any], names: dict[str, str]) -> dict[str, Any]:
    role, content = mapped["role"], mapped.get("content") or ""
    message: dict[str, Any] = {"role": "system" if role == "developer" else role}
    if isinstance(content, str):
        message["content"] = content
    else:
        message["content"] = "\n".join(p["text"] for p in content if p["type"] == "text")
        images: list[str] = []
        for part in content:
            if part["type"] == "image_url":
                header, _, data = part["image_url"]["url"].partition(",")
                if not header.startswith("data:image/") or not header.endswith(";base64"):
                    raise UnexpectedModelBehavior("Ollama requires inline images")
                images.append(data)
        if images:
            message["images"] = images
    if role == "tool":
        message["tool_name"] = names[mapped["tool_call_id"]]
    if role == "assistant" and (thinking := mapped.get("thinking")):
        message["thinking"] = thinking
    calls: list[dict[str, Any]] = []
    for call in mapped.get("tool_calls", ()):
        function = call["function"]
        names[call["id"]] = function["name"]
        calls.append({"function": {
            "name": function["name"], "arguments": json.loads(function["arguments"]),
        }})  # fmt: skip
    if calls:
        message["tool_calls"] = calls
    return message


class NativeOllamaModel(OpenAIChatModel):
    """Reuse the framework's prompt mapping and send it to Ollama's native route."""

    def __init__(
        self,
        model: str,
        provider: OpenAIProvider,
        context_size: int,
        api_key: str | None,
    ) -> None:
        """Bind a model and context size to the selected Ollama profile."""
        profile = merge_profile(
            provider.model_profile(model),
            OpenAIModelProfile(openai_chat_thinking_field="thinking"),
        )
        super().__init__(model, provider=provider, profile=profile)
        self.context_size = context_size
        self.api_key = api_key

    @property
    def system(self) -> str:
        """Identify the transport in model responses."""
        return "ollama"

    def _chat_url(self) -> httpx.URL:
        url = httpx.URL(self.base_url)
        base = url.path.rstrip("/").removesuffix("/v1")
        return url.copy_with(path=f"{base}/api/chat")

    async def request(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
    ) -> ModelResponse:
        """Collect the same native response for a non-interactive caller."""
        async with self.request_stream(
            messages,
            model_settings,
            model_request_parameters,
        ) as stream:
            async for _ in stream:
                pass
            return stream.get()

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        """Send one native chat request, including each continuation after a tool result."""
        check_allow_model_requests()
        settings, params = self.prepare_request(model_settings, model_request_parameters)
        settings = settings or {}
        mapped = await self._map_messages(messages, params, model_settings=settings)
        names: dict[str, str] = {}
        options: dict[str, Any] = {"num_ctx": self.context_size}
        if "temperature" in settings:
            options["temperature"] = settings["temperature"]
        if "max_tokens" in settings:
            options["num_predict"] = settings["max_tokens"]
        body: dict[str, Any] = {
            "model": self.model_name,
            "messages": [_native_message(dict(m), names) for m in mapped],
            "stream": True,
            "truncate": False,
            "shift": False,
            "options": options,
        }
        tools = params.declared_function_tools
        if tools or params.output_tools:
            body["tools"] = [
                self._map_tool_definition(t, settings) for t in tools + params.output_tools
            ]
        if params.thinking is not None:
            body["think"] = params.thinking is not False
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else None
        async with (
            httpx.AsyncClient(timeout=settings.get("timeout", 60)) as client,
            client.stream("POST", self._chat_url(), json=body, headers=headers) as response,
        ):
            if response.is_error:
                error = (await response.aread()).decode(errors="replace")
                raise ModelHTTPError(response.status_code, self.model_name, error)
            yield _OllamaStream(params, str(self.model_name), str(self._chat_url()), response)


@dataclass
class _OllamaStream(StreamedResponse):
    _model: str
    _url: str
    _response: httpx.Response
    _started: datetime = field(default_factory=lambda: datetime.now(UTC))
    _usage_received: bool | None = field(default=False, init=False)

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def provider_name(self) -> str:
        return "ollama"

    @property
    def provider_url(self) -> str:
        return self._url

    @property
    def timestamp(self) -> datetime:
        return self._started

    async def _get_event_iterator(self) -> AsyncIterator[ModelResponseStreamEvent]:
        async for line in self._response.aiter_lines():
            if not line:
                continue
            chunk = cast(dict[str, Any], json.loads(line))
            if error := chunk.get("error"):
                raise ModelHTTPError(400, self.model_name, error)
            message: dict[str, Any] = chunk.get("message", {})
            if thinking := message.get("thinking"):
                for event in self._parts_manager.handle_thinking_delta(
                    vendor_part_id=None,
                    content=thinking,
                    id="thinking",
                    provider_name="ollama",
                ):
                    yield event
            if content := message.get("content"):
                for event in self._parts_manager.handle_text_delta(
                    vendor_part_id=None,
                    content=content,
                ):
                    yield event
            for call in message.get("tool_calls", ()):
                function = call["function"]
                yield self._parts_manager.handle_tool_call_part(
                    vendor_part_id=None, tool_name=function["name"], args=function["arguments"],
                )  # fmt: skip
            if chunk.get("done"):
                self.finish_reason = "length" if chunk.get("done_reason") == "length" else "stop"
                self._add_usage(RequestUsage(
                    input_tokens=chunk.get("prompt_eval_count", 0),
                    output_tokens=chunk.get("eval_count", 0),
                ), reported="prompt_eval_count" in chunk or "eval_count" in chunk)  # fmt: skip
                return
        raise UnexpectedModelBehavior("Ollama ended the stream before the final frame")
