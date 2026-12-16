"""Which models a provider offers, so Settings can show a list instead of asking for a model id."""

import logging
import re

from studiolo.agents.profiles import (
    KEYLESS,
    LOCAL_PLACEHOLDER_KEY,
    OLLAMA_DEFAULT_URL,
    ModelProfile,
)
from studiolo.contracts.profiles import CatalogModel

log = logging.getLogger(__name__)
TIMEOUT_SECONDS = 10.0
# Providers list everything they host. These families cannot hold a text conversation, so choosing
# one could only fail. The owner can still type any id by hand.
_NOT_FOR_CHAT = (
    "embedding", "moderation", "whisper", "tts", "transcribe", "audio", "realtime", "image",
    "dall-e", "sora", "babbage", "davinci", "-instruct", "robotics", "computer-use",
    "-live", "-search",
)  # fmt: skip
# OpenAI serves these only through its Responses API; Studiolo calls Chat Completions.
_OPENAI_RESPONSES_ONLY = ("codex", "deep-research", "-pro-")
# A dated copy is frozen: "gpt-x-2026-01-31" or the older "gpt-x-0613".
_DATED = re.compile(r"^(?P<name>.+?)-(?:\d{4}-\d{2}-\d{2}|\d{4})$")
_GOOGLE_PREFIX = "models/"
_GOOGLE_CHAT_ACTION = "generateContent"

# Which hosted models read images, by exact id, as each provider documented them on 2026-12-17:
# developers.openai.com/api/docs/models/<id>, aistudio.google.com/docs/models and
# platform.claude.com/docs/en/build-with-claude/vision. An id that is not here says no until the
# owner says yes, so add a model only after its own page says it takes image input.
_READS_IMAGES = {
    "openai": frozenset({
        "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.1-terra",
        "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna",
        "gpt-5.5", "gpt-5.5-2026-04-23", "gpt-5.4", "gpt-5.4-2026-03-05", "gpt-5.4-mini",
        "gpt-5.4-mini-2026-03-17", "gpt-5.4-nano", "gpt-5.4-nano-2026-03-17", "gpt-5.2",
        "gpt-5.2-2025-12-11", "gpt-5.1", "gpt-5.1-2025-11-13", "gpt-4.1", "gpt-4.1-2025-04-14",
        "gpt-4.1-mini", "gpt-4.1-mini-2025-04-14", "gpt-4o", "gpt-4o-2024-11-20",
        "gpt-4o-2024-08-06", "gpt-4o-mini", "gpt-4o-mini-2024-07-18", "chat-latest",
    }),
    "anthropic": frozenset({
        "claude-fable-5-2", "claude-mythos-5-2", "claude-fable-5-1", "claude-mythos-5-1",
        "claude-fable-5", "claude-mythos-5", "claude-mythos-preview", "claude-opus-5-5",
        "claude-opus-5", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5",
        "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6",
        "claude-opus-4-5-20251101", "claude-opus-4-5", "claude-haiku-4-5-20251001",
        "claude-haiku-4-5",
    }),
    "google": frozenset({
        "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash",
        "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite",
        "gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools", "gemini-3-flash-preview",
        "gemini-2.5-flash-lite",
    }),
}  # fmt: skip


def reads_images(profile: ModelProfile) -> bool:
    """Whether images may be sent to this profile's model.

    The owner's choice wins. Otherwise only a model listed above, at its provider's own address,
    says yes: what a local or owner-chosen server runs cannot be known from a name.
    """
    if profile.can_read_images is not None:
        return profile.can_read_images
    # The Google client ignores a base URL (see `resolve_model`), so it is always Google's own.
    if profile.base_url is not None and profile.provider != "google":
        return False
    return profile.model in _READS_IMAGES.get(profile.provider, frozenset())


def _can_chat(model_id: str) -> bool:
    """Whether a hosted model can hold a text conversation."""
    return not any(part in model_id.lower() for part in _NOT_FOR_CHAT)


def _openai_can_chat(model_id: str) -> bool:
    """Decide the same for OpenAI. A fine-tune is always offered: its name can hold any word."""
    if model_id.startswith("ft:"):
        return True
    # The added dash makes "-pro-" match a name that ends in "-pro" too.
    padded = f"{model_id.lower()}-"
    return _can_chat(model_id) and not any(part in padded for part in _OPENAI_RESPONSES_ONLY)


def _anthropic_models(key: str, base_url: str | None) -> list[CatalogModel]:
    from anthropic import Anthropic

    with Anthropic(
        api_key=key, base_url=base_url, timeout=TIMEOUT_SECONDS, max_retries=0
    ) as client:
        page = client.models.list(limit=1000)
        return [CatalogModel(id=m.id, label=m.display_name or m.id) for m in page.data]


def _google_models(key: str) -> list[CatalogModel]:
    from google.genai import Client
    from google.genai.types import HttpOptions

    options = HttpOptions(timeout=int(TIMEOUT_SECONDS * 1000))
    found: list[CatalogModel] = []
    with Client(api_key=key, http_options=options) as client:
        for model in client.models.list():
            model_id = (model.name or "").removeprefix(_GOOGLE_PREFIX)
            if not model_id or _GOOGLE_CHAT_ACTION not in (model.supported_actions or []):
                continue
            if _can_chat(model_id):
                found.append(CatalogModel(id=model_id, label=model.display_name or model_id))
    return found


def _dated_copies_last(models: list[CatalogModel]) -> list[CatalogModel]:
    """Move a dated copy to the end when the same model is also offered without a date."""
    offered = {m.id for m in models}

    def is_copy(model: CatalogModel) -> bool:
        dated = _DATED.match(model.id)
        return dated is not None and dated["name"] in offered

    return sorted(models, key=is_copy)  # a stable sort: each half keeps its order


def _openai_models(provider: str, key: str, base_url: str | None) -> list[CatalogModel]:
    from openai import OpenAI

    with OpenAI(api_key=key, base_url=base_url, timeout=TIMEOUT_SECONDS, max_retries=0) as client:
        listed = client.models.list().data
    if provider != "openai":  # a server the owner runs: show exactly what it serves
        return [CatalogModel(id=m.id, label=m.id) for m in listed]
    # OpenAI returns no useful order, so put the newest first. Some proxies leave `created` out.
    newest_first = sorted(listed, key=lambda m: getattr(m, "created", None) or 0, reverse=True)
    chat_models = [m for m in newest_first if _openai_can_chat(m.id)]
    return _dated_copies_last([CatalogModel(id=m.id, label=m.id) for m in chat_models])


def fetch_models(provider: str, key: str | None, base_url: str | None) -> list[CatalogModel]:
    """Ask the provider for its models. Raises whatever its SDK raises (see `catalog_failure`)."""
    used_key = key or LOCAL_PLACEHOLDER_KEY
    if provider == "anthropic":
        return _anthropic_models(used_key, base_url)
    if provider == "google":
        return _google_models(used_key)
    if provider == "ollama" and base_url is None:
        base_url = OLLAMA_DEFAULT_URL
    return _openai_models(provider, used_key, base_url)


def needs_key_first(provider: str, key: str | None, base_url: str | None) -> bool:
    """Whether there is no point asking yet: a hosted provider and no key.

    A server at another address may work without one. Google is always called at its own address.
    """
    if key is not None or provider in KEYLESS:
        return False
    return base_url is None or provider == "google"


def _http_status(exc: Exception) -> int | None:
    """Read the HTTP status off an SDK error (OpenAI/Anthropic `status_code`, Google `code`)."""
    for name in ("status_code", "code"):
        value: object = getattr(exc, name, None)
        if isinstance(value, int):
            return value
    return None


def key_was_rejected(provider: str, exc: Exception) -> bool:
    """Whether the provider refused the key. Google answers 400, the others 401 or 403."""
    status = _http_status(exc)
    return status in (401, 403) or (provider == "google" and status == 400)


def catalog_failure(provider: str, exc: Exception) -> str:
    """Say why there is no list, in plain words.

    The text never quotes the exception: SDK messages can hold part of the key.
    """
    log.info("model list for %s failed: %s", provider, type(exc).__name__)
    status = _http_status(exc)
    if key_was_rejected(provider, exc):
        return "The provider rejected the key. Check that it is correct and still active."
    if status == 404:
        return "This address does not offer a list of models."
    if status == 429:
        return "The provider says you are over your rate limit or quota."
    if status is not None:
        return f"The provider answered with an error (HTTP {status})."
    kind = type(exc).__name__.lower()
    if "timeout" in kind:
        return "The provider took too long to answer."
    if "connect" in kind:
        if provider == "ollama":
            return "Could not reach Ollama. Start it on this computer, then try again."
        return "Could not reach the provider. Check the address and your connection."
    return f"The list of models could not be loaded ({type(exc).__name__})."
