---
title: "Core kernel"
status: pending
priority: P1
---

# Phase 04 — Core kernel

Build: Action Registry (zod in/out, permission read|write|dangerous), Event Bus, Approval Gate, Scheduler stub, AppError; storage (Drizzle SQLite, migrations, vault fs adapter, FTS5, sqlite-vec with embedding_model_id/dim/normalization); server mounts registry over HTTP with loopback + per-launch token.
Also: per-action surfaces/scopes/idempotency/outbox/version; one write service (UUID frontmatter, atomic rename, transaction + outbox, watcher origin markers); SQLite backup before migrations; Origin/CSRF + scoped tokens.

Validation: contract tests — same action via HTTP and in-process returns identical result; reindex from vault reproduces index.
