# Phase 04 core kernel: implementation report

Status: DONE_WITH_CONCERNS (nothing committed; controller commits). Final run: `pnpm check` exit 0, `pnpm e2e` exit 0.

## Acceptance results

| # | Check | Result |
|---|---|---|
| 1 | HTTP (TestClient+token) vs in-process `invoke` identical | `test_http_and_in_process_results_are_identical` pass |
| 2 | Reindex reproduces index; FTS "tiếng việt" <-> "tieng viet" | `test_reindex_reproduces_index_after_rows_are_deleted`, `test_fts_matches_vietnamese_*` pass (d-stroke folded in code; verified FTS5 alone does not fold it) |
| 3 | Crash safety | replace raises -> old bytes, no tmp, no row/outbox; commit fails after rename -> old bytes restored / new file unlinked. Both tested |
| 4 | 401 / 403 Origin / 400 Host / surface | no token 401, wrong token 401, foreign Origin 403 (also on /health), foreign Host 400, non-ui action has no route -> 404 problem (in-process: 403 `surface_not_exposed`) |
| 5 | Approvals | agent write pending; approve executes once; 2nd approve/deny -> 409; deny recorded; tainted ui write pending; tainted/agent cannot decide; failed execution leaves approval pending |
| 6 | SSE | real uvicorn thread + httpx stream: `id:` lines, headers, no gzip, Last-Event-ID resume, live delivery, heartbeat, bad id -> 422 |
| 7 | Backup before migration | temp 0002 migration; backup still reports 0001 and lacks the new table; failed migration still leaves the backup |
| 8 | `pnpm check` exit 0 (ruff, pyright strict, import-linter, 74 tests, cov 95%, biome, tsc, vitest, build, drift); `pnpm e2e` exit 0 (6 tests) |

## Decisions

- Write ordering: stage temp (fsync) -> DB statements -> `os.replace` -> COMMIT (`storage/uow.py`). Commit failure after rename restores prior bytes best-effort; files stay source of truth, `reindex` heals.
- Vault service lives in `storage` (it owns DB + files); kernel composes it via `UnitOfWork`.
- Trash: file rewritten to `.trash/<id>.md` with `trashed_at`/`trashed_from` frontmatter so reindex derives `deleted_at` deterministically.
- Origin markers + `external_changes()` filter implemented; no `watchfiles` dependency yet (no watcher exists in this phase).
- Deps added: sqlalchemy, alembic, platformdirs, pyyaml (+types-pyyaml dev); `sqlite-vec` as optional extra `vector` (it loads on this machine).
- `ErrorCode.TAINTED_CONTEXT` added; `approvals.decide` is `gated=False` and refuses tainted callers.
- Idempotency key on a non-`idempotent` action is rejected (never silently ignored).
- `pnpm dev` now sets `STUDIOLO_HOME` (default `<repo>/.studiolo-dev`, gitignored) for both processes; Playwright sets a tmp dir for both servers; vite proxy reads only the env var and returns 502 if the token file is missing.
- Added `@types/node` (frontend dev) for the vite config; added `frontend/e2e/api-auth.spec.ts`.
- Docs: Design section in phase file, "Kernel runtime" in `docs/system-architecture.md`, phase status `completed`.
- Reindex hardening (from review): hand-dropped or incomplete notes get `id`, `created`, `updated` frozen into their frontmatter (from mtime) so repeated reindex runs are `unchanged`; a copied note keeps the id on the already-indexed path and the copy gets a fresh id (both stay indexed, nothing skipped); temp files carry a uuid suffix so concurrent writers never share one. The reindex test compares full records plus FTS rows, with a trashed and a hand-dropped note.
- Config changes to review: ruff per-file ignores for tests (`PT018`, `PT012`, `SIM117`); `pythonpath = ["."]` in pytest config (tests import `tests.helpers`); `@types/node` + `"node"` in frontend tsconfig `types`; `.studiolo-dev/` in `.gitignore`.
- Normalized CRLF -> LF on files touched (repo is `eol=lf`).

## Concerns

- Plain `studiolo serve` (no vite proxy): a browser cannot obtain the token. Fine for dev/e2e; the desktop shell or a served-UI phase must inject it.
- Browser `EventSource` cannot send `Authorization`; the UI must use fetch-stream (architecture doc already assumes it).
- Windows token file protection is `icacls` best effort; `chmod 0600` only effective on POSIX.
- SQLite pysqlite legacy transaction mode is relied on (SELECT before first DML takes no lock).
- `kernel/__init__` exports function `invoke`, shadowing submodule `studiolo.kernel.invoke` as an attribute; imports of `studiolo.kernel.invoke` still work.

## Unresolved questions

- Should `.studiolo-dev` be the dev data location, or should dev use the real user data dir?

## Review fixes (code review of 2026-12-02)

Final run: `pnpm check` exit 0 (118 pytest tests, cov 95%, pyright strict, import-linter, drift) and `pnpm e2e` exit 0 (6 tests). Race tests were mutation-checked: with `BEGIN IMMEDIATE` disabled the three race tests fail.

| ID | Fix | Test |
|---|---|---|
| H1 | Write units run `BEGIN IMMEDIATE` (engine `begin` event, `isolation_level=None`, `unit_of_work(write=...)`; read-only actions use a deferred BEGIN; idempotency keys count as writes). Retry only on the idempotency-key PK IntegrityError | two-thread: double approve runs once, racing key runs once + replays, same `expected_hash` -> one CONFLICT |
| H2 | `write_note`/trash/restore hash the on-disk bytes against the index (CONFLICT, or missing file); staged file ops carry `verify_prior`, re-checked at apply time (reindex rewrites too) | external edit, vanished file, edit between stage and commit |
| M1 | Reindex refuses empty/missing vault or >50% drop unless `force` (action input `force`, CLI `--force`); new code `reindex_refused` | action + CLI + 50% case |
| M2 | Files with an id are never rewritten; id-less files get missing `id/created/updated` inserted textually (BOM, CRLF, comments, body kept); missing timestamps on id'd files reuse indexed values else mtime; two-phase upsert handles path swaps. Copies of an id are skipped and reported (indexed path wins) | byte-exact tests, swap test |
| M3 | `replace_file`: 5 tries / ~250 ms on PermissionError, then `AppError VAULT_ERROR` (all OSError mapped) | flaky + persistent |
| M4 | `rollback_files` reverts every op, always removes temps, raises once; `applied` is set before `fsync_dir` | failing revert, failing fsync |
| M5 | SSE without `Last-Event-ID` starts at newest id; `?since=` explicit (0 = replay all); `bus.prune()` drops relayed outbox/events >14 days at start and daily on relay (ids never reused) | tail test, prune test |
| M6 | `approvals.decide` re-checks surface exposure, wraps stored-input validation errors as `approval_stale` before claiming (stays pending) | both cases |
| M7 | Paths reject `:<>"\|?*`, control chars, reserved device names (any extension), trailing dot/space; casefold uniqueness check in write and restore | parametrized + case clash |
| M8 | Migration lock file (30 s wait, stale takeover), restore from the pre-migration backup on failure, keep newest 10 backups | half-applied failure, lock, retention |
| L1 | websocket scopes refused by the security middleware | test |
| L3 | Anchored frontmatter fences (`^---[ \t]*$`) | test |
| L4 | Anything under `.trash/` is indexed as deleted (mtime if no `trashed_at`), never searchable | test |
| L6 | Idempotency-Key 1-200 chars (HTTP 422, in-process `invalid_input`) | test |
| extra | UI origins configurable: `create_app(ui_ports=...)` or env `STUDIOLO_UI_PORTS` (default 5173,4173; the serve port is always allowed) | origin + env tests |

Deviation to flag: the earlier advisor rule "a copy gets a fresh id and stays indexed" is replaced by the reviewer's "never rewrite files with an id"; the copy is skipped and listed in `skipped`. Accepted per review: L2 (token file race), L5 (marker eviction). Note: `backend/openapi.json` stays in the generator's native line endings so the drift check passes on Windows; git normalizes it.
