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
- Gate by principal as well as by taint: outside principals (the built-in agents and MCP clients) always need approval for writes, whatever the content. Taint marks untrusted content; it is a second reason to ask, never the only one. What an outside principal writes is stored as untrusted, with the caller as author.
- Keep an audit log.
- Serve MCP over stdio by default; HTTP MCP is opt-in.

## Options considered
- Detection-only filters

## Consequences
Safe by construction. Some extra approval clicks.
