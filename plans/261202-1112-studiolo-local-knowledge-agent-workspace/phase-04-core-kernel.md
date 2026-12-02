---
title: "Core kernel"
status: completed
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

## Design

**Module map** (`backend/src/studiolo/`, imports only point down the layer chain)
- `contracts/`: `errors` (AppError + stable `ErrorCode`, `Problem` JSON), `permissions` (Permission, Surface), `ids` (UUID helpers, UTC clock), shared models (`notes`, `approvals`, `system`).
- `storage/`: `paths` (StudioloHome, platformdirs, `STUDIOLO_HOME`), `database` (engine, PRAGMAs, sqlite-vec probe), `migrate` (Alembic runner + pre-migration backup), `migrations/` (0001), `uow` (UnitOfWork: DB txn + staged file ops), `frontmatter`, `vault` (write service, trash, reindex, origin markers), `search` (FTS query folding).
- `kernel/`: `registry` (ActionSpec, ActionRegistry), `context` (CallerContext, ActionContext), `invoke` (single path), `approvals` (gate), `events` (outbox relay, bus), `scheduler` (stub), `system_actions` (system.info, approvals.list/decide, vault.reindex), `kernel` (wiring: Kernel).
- `api/`: `app` (factory, lifespan), `security` (ASGI middleware: Origin, token), `actions` (one typed route per ui action), `events` (SSE), `problems` (exception handlers). `cli/`: serve, export-openapi, reindex, doctor, backup.

**Action spec**: `registry.action(name=, input=Model, output=Model, permission=, surfaces=frozenset(), idempotent=False, version=1)` decorates `handler(ctx: ActionContext, input) -> output`; explicit `registry.register(spec)` also works. `ActionRegistry()` is empty; `register_system_actions(registry)` is explicit. `idempotent=True` means the action accepts `ctx.idempotency_key` (a key on a non-idempotent action is rejected, never silently ignored).

**Invoke flow** `invoke(kernel, name, raw_input, caller) -> InvokeResult(output | approval, replayed)`:
1. lookup (404 `action_not_found`), surface exposed? else 403 `surface_not_exposed`; validate input (422 `invalid_input`).
2. one UnitOfWork: idempotency lookup (same key+action+input hash -> stored output, `replayed`; other action/input -> 409 `idempotency_conflict`).
3. approval gate: `permission != read` and (`surface == agent` or `caller.tainted`) -> persist pending `approvals` row + outbox `approval.requested`, return `approval` (HTTP 202). Same (action, key) never creates a second pending row.
4. handler runs inside the UoW (`ctx.session`, `ctx.emit()` -> outbox rows), idempotency row stored, UoW commit (staged file renames, then DB commit); any error rolls everything back. 5. after commit the bus relays outbox -> `events` -> subscribers.
`approvals.decide` claims the row with `UPDATE ... WHERE status='pending'` (rowcount 1 or 409 `approval_already_decided`), re-validates the stored input and runs the handler with the gate skipped, all in the decide transaction: a failing handler leaves the approval pending, success stores the result, a second approve is rejected. Deny only records.

**Vault write ordering** (UnitOfWork): write temp file in the target dir + fsync, run DB statements (row, FTS, chunks, outbox) in the open transaction, `os.replace` all staged files, then COMMIT. replace fails -> DB rollback, temps removed, old note intact. COMMIT fails after replace -> prior bytes restored (best effort; the file is the source of truth and `reindex` heals the rest). Origin markers (path -> hash, TTL) let a watcher skip self-writes. Soft delete rewrites the file into `.trash/<id>.md` with `trashed_at`/`trashed_from` frontmatter (so reindex derives `deleted_at` deterministically); restore moves it back.

**Tables (migration 0001, kernel only)**: `notes`, `chunks` (embedding_model_id, dim, normalization, vector blob nullable), `notes_fts` (FTS5, `unicode61 remove_diacritics 2`, đ folded in code), `outbox`, `events` (AUTOINCREMENT id), `approvals`, `idempotency_keys`, `runs` (skeleton). Backup copies the DB (sqlite online backup) to `<home>/backups/` before any pending migration on an existing DB.

**Token / Origin**: `create_app` mints `secrets.token_urlsafe(32)`; lifespan writes `<home>/session.token` (0600; icacls best effort on Windows). Order: TrustedHost (400) -> Origin (403 unless absent or http://127.0.0.1|localhost on the serve/5173/4173 port) -> Bearer token, constant-time (401). `/api/health` skips the token only. Vite proxies read the token file per request and inject `Authorization`.

**SSE** `GET /api/events` (token required): `id: <events.id>`, `event: <topic>`, `data: <json>`, blank line; `retry: 2000` first; `: heartbeat` every 15 s idle; resume from `Last-Event-ID` (header). Headers `Cache-Control: no-cache`, `X-Accel-Buffering: no`, no GZip middleware. Wakes on in-process publish, polls the table every 1 s for other writers (CLI).

## Result (2026-12-02 20:45)

- Built: contracts (errors, permissions, ids), storage (SQLAlchemy + Alembic 0001, vault write service, FTS5 with diacritic folding, reindex, outbox, doctor), kernel (registry, single invoke path, approval gate, event bus, scheduler stub, system actions), api (typed action routes, token/Origin/Host guards, SSE with resume), and the CLI commands `reindex`, `doctor` and `backup`.
- Gates: `pnpm check` exit 0 (re-run by the controller: 118 tests, 95% coverage), `pnpm e2e` 6/6.
- Code review: 0 critical. 2 high findings fixed (write serialization with `BEGIN IMMEDIATE` plus two-thread tests; external-edit detection). 8 medium fixed, low partly fixed. See `reports/`.
- Decision: a copied note that reuses an existing id is skipped and listed in the reindex report for now. Phase 5 gives such copies a fresh id, written only into the id line.
- Carry to phase 5: the server must deliver the session token to the browser itself (no dev proxy), and the UI must read SSE without `Authorization` headers.
