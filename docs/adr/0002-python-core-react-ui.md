# 0002 — Python core with a React/TypeScript UI

- Status: Accepted (owner confirmed 2026-12-02)
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Studiolo is an agent harness that ingests learning material. A weighted trade-off review (in the PRD, 'Choosing the stack') scored the options: A TypeScript-only 3.70, B Python + React/TS 4.50, C Python + LangGraph 3.90.

## Decision
The backend is Python 3.12 + FastAPI, managed with uv. The frontend is React 19 + TypeScript + Vite. The contract is Pydantic models, exported as OpenAPI, turned into a generated TS client; CI fails when the generated client drifts from the API.

## Options considered
- A: TypeScript end to end (Hono + Vercel AI SDK)
- C: Python + LangGraph

## Consequences
Gains: the best agent harness and ingestion ecosystem (trafilatura, PyMuPDF, fastembed, Vietnamese segmenters), and it matches the owner's strengths. Costs: two languages, and the desktop build needs a Python sidecar (phase 9).
