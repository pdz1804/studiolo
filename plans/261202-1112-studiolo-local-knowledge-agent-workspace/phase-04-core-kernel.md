---
title: "Core kernel"
status: pending
priority: P1
---

# Phase 04 — Core kernel

Context: ADR 0004/0005/0007/0008, prd.md data model, AGENTS.md rules 1, 2, 5, 6.

## Requirements
- **Action Registry:** each action has a name, Pydantic input/output models, permission `read|write|dangerous`, explicit `surfaces` (ui, agent, mcp, cli; none by default), idempotency, version and handler. One invoke path for every surface.
- **Event bus + outbox:** events are written in the same transaction as the change, then relayed; SSE `/api/events` with `Last-Event-ID` resume.
- **Approval gate:** writes from the agent surface become pending approvals; tainted writes always ask; approvals are persisted.
- **Storage:** SQLAlchemy 2 + Alembic; SQLite with WAL; FTS5; chunks carry `embedding_model_id`, `dim` and `normalization` from migration 1; sqlite-vec when available; automatic backup before migrations.
- **Vault write service:** UUID frontmatter, temp file + `os.replace`, transaction + outbox, origin markers so the watcher ignores self-writes, deterministic `reindex`.
- **Server security:** loopback bind, per-launch token, Origin check, typed `AppError` → JSON problem.

## Validation
- Contract test: the same action through HTTP and in-process returns identical results.
- Reindex from the vault reproduces the index.
- An interrupted write never leaves a partial note.
- Requests without the token or with a foreign Origin are rejected.
