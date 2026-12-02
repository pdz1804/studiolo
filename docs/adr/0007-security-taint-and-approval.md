# 0007 — Loopback, scoped tokens, taint tracking, approval gate

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Captured web pages may contain prompt injections. Detection cannot be made reliable.

## Decision
- Bind to loopback only.
- Issue per-client scoped tokens.
- Validate Origin and CSRF.
- Rate-limit.
- Track taint (provenance) on context and tool calls: any write influenced by untrusted content asks the user.
- Keep an audit log.
- Serve MCP over stdio by default; HTTP MCP is opt-in.

## Options considered
- Detection-only filters

## Consequences
Safe by construction. Some extra approval clicks.
