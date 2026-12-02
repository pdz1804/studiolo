# 0003 — pydantic-ai runtime with real SSE streaming

- Status: Accepted (owner confirmed 2026-12-02)
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Agents must be a real framework (no hand-written loop, no keyword intent routing). The owner requires true token streaming, with no fake chunking of a finished answer.

## Decision
- The Agent Runtime uses pydantic-ai and pydantic-ai-harness (Skills, Permissions, step persistence, a conversation store).
- Chat and run endpoints stream `Agent.run_stream_events()` through `VercelAIAdapter.dispatch_request()` as SSE into AI SDK UI `useChat`.
- Approvals are deferred tools.
- Agents bind to Model Profiles.
- Forbidden: `run()` or `run_sync()` followed by chunking; gzip or buffering on SSE routes.
- Required: a test with a scripted streaming model proves the first frame reaches the client before the model's last token.

## Options considered
- LangGraph
- Vercel AI SDK (TS)
- A custom loop

## Consequences
Streaming and approvals come from the framework. The cost is pinning to a fast-moving library: pin the minor version and read the changelog on every bump.
