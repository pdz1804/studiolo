# 0005 — One Action Registry with explicit exposure

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
The agent harness is the core, and every feature must be usable by people, agents, MCP clients and scripts.

## Decision
Every capability is an action with:
- an id;
- input and output schemas;
- a permission (read, write or dangerous);
- its surfaces (ui, agent, mcp, cli). Nothing is exposed to MCP or agents by default;
- an idempotency key;
- a transaction boundary;
- emitted events;
- a version.

Modules never import each other.

## Options considered
- A separate API per surface

## Consequences
Features plug in once. What agents can reach is always a deliberate choice.
