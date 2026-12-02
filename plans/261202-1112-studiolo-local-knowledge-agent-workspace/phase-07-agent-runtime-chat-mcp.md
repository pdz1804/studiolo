---
title: "Agent runtime + Chat + MCP"
status: pending
priority: P1
---

# Phase 07 — Chat, Model Profiles, Agents and MCP

Context: ADR 0003/0005/0006/0007, prd.md §6.3 and §6.3b.

## Requirements
- Model Profiles (fast / deep / offline) mapped to providers (Anthropic, OpenAI, Google, Ollama); keys in the OS keychain.
- A tool adapter turns registry actions with the `agent` surface into pydantic-ai tools; writes become deferred tools that wait for approval.
- Chat streams `run_stream_events()` through `VercelAIAdapter` as SSE into AI SDK `useChat`. **Real streaming only.**
- Answers cite notes; the run trace is shown.
- Agents tab: System agents (`system/agents/*.yaml`, read-only, Duplicate to edit) and Yours (vault), with a builder; `@agent` and `/skill` pickers in every composer.
- MCP server over the same registry (stdio by default; Streamable HTTP opt-in) and a CLI.
- Authority attenuation once untrusted content enters the context.

## Validation
- A streaming test proves the first frame reaches the client before the scripted model finishes.
- An MCP client test adds a note and moves a card through the approval gate.
- An injection fixture page cannot trigger a write without the user.
