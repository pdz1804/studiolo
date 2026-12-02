# Phase 05 part A: Library + Capture + first agent loop (backend)

Status: DONE_WITH_CONCERNS. Part B (React Library UI) not started, so `phase-05-library-and-capture.md` stays `in-progress`. Nothing committed or pushed.

## Gates (final run)

| Gate | Result |
|---|---|
| `pnpm check` | exit 0: ruff format/check, pyright strict 0 errors, import-linter 2 kept, pytest 193 passed at 94.19% coverage (floor 80), biome, tsc, vitest, vite build, OpenAPI drift clean |
| `pnpm e2e` | exit 0, 9 passed (3 new: cookie attributes, cookie-only auth + 403s, browser `EventSource` + `document.cookie === ""`) |
| pyright in CI-equivalent env | `uv sync --locked` (no extras) then pyright strict: 0 errors (see Fixes) |
| Real network smoke | `HttpFetcher().fetch("https://example.com/")` OK (577 B), `http://github.com/` followed redirect to `https://github.com/` OK (538 KB). IP pinning + `sni_hostname` works with real TLS. |

## Acceptance map

| Requirement | Evidence (tests) |
|---|---|
| fixture URL -> capture.submit -> Distill (FunctionModel) -> draft in inbox (tainted, pending) -> accept -> `.md` with `id` frontmatter -> `search.query` with and without diacritics | `test_capture_distill.py::test_fixture_url_to_searchable_vault_note` (real loopback HTTP server through `HttpFetcher(allow_private=True)`) |
| delete -> trash -> restore same id; collection delete/restore re-files; duplicate new id; stale hash -> CONFLICT | `test_library.py` |
| SSRF: private IPs (v4, v6, mapped, metadata, CGNAT), file://, ftp, creds, oversized declared and streamed, redirect to private/file, redirect loop | `test_fetch_ssrf.py` (29 cases) |
| agent cannot write accepted note; draft tainted; budget enforced with looping model | `test_agent_cannot_write_...`, `test_looping_model_is_stopped_by_the_step_budget` |
| steps recorded live (no run-then-fake) | `test_run_is_persisted_with_live_steps_and_tokens`: from inside the model's 2nd request the DB already holds 4 steps |
| cookie auth on `/api/events` and actions; cross-origin 403 | `test_spa_cookie.py` (TestClient + real uvicorn) and `cookie-auth.spec.ts` |
| reindex fresh id for copies, only `id:` line changes | `test_vault.py` + `test_frontmatter_replace_id.py` (quotes, CRLF, BOM, comment, body line untouched) |

## What was built

- **Migration 0002**: `collections`, `collection_trashed_members`, `note_tags`, `note_props`, append-only `note_versions` (UPDATE trigger aborts), `source_snapshots` (always `untrusted`), `review_items`, `run_steps`, extra `runs` columns.
- **storage**: `note_props`, `note_versions`, `embeddings` (Embedder protocol, FastEmbedder lazy, RRF fusion, model-scoped vector rank); `VaultService.write_note` takes `extra` frontmatter + `author` and appends the history row itself (so no path can skip it), plus `purge_note`; `frontmatter.replace_id`; reindex reassigns duplicate ids and reports them (`ReindexReport.reassigned`).
- **kernel**: `Kernel(embedder=...)` (env `STUDIOLO_EMBEDDING_MODEL`), `system.info` gains `search_mode` / `embedding_model`.
- **modules/library** (30 actions registered in the app): collections list/create/update/delete/restore; notes list/get/create/update/duplicate/delete/restore/purge; tags; trash list/restore/purge; review list/accept/reject; `library.draft` (agent only); `search.query`. Agent surface gets only read actions + draft.
- **modules/capture**: `capture.submit` queues only; `CapturePipeline` (fetch, trafilatura, snapshot, Distill) outside any write transaction; `CaptureWorker` (bus subscriber hands ids to a pool; start-up sweep requeues leftovers); `capture.get`.
- **agents**: `profiles` (ModelProfile `fast`, keyring + env fallback, `model_unavailable` with exact missing variable), `distiller` (one tool, `UsageLimits(request_limit=6, tool_calls_limit=4)`, driven by `Agent.iter`), `run_store` (each run/step its own short transaction), `runs.list/get`.
- **api/cli**: `mount_spa` + cookie auth in `SecurityMiddleware`; CLI `capture`, `action`, `set-key`; `reindex` prints reassigned ids; `serve` serves `frontend/dist`.
- Docs: `system-architecture.md`, `AGENTS.md` status line, `THIRD_PARTY_NOTICES.md`. OpenAPI + client regenerated.

## Decisions to review

1. **`library.draft` is `gated=False`.** A tainted agent write would otherwise become a generic approval, and accepting it would then need a second step. The draft can only insert a pending `review_items` row (never vault or `notes`); the inbox is its approval step. `registry.py` comment and the architecture doc now state this exemption explicitly. Test proves no vault file / notes row, taint copied from caller.
2. **Accepting from tainted context is held by the existing gate** (returns an approval), not rejected in the handler. An earlier in-handler check would have made an approved accept impossible.
3. **Capture runs outside the action transaction**, triggered by an event and not by the handler, because a fetch + LLM run inside `BEGIN IMMEDIATE` would block every writer.
4. Run steps are recorded with `Agent.iter` + `node.stream` (deterministic ordering), not `run_stream_events` (producer/consumer queue made "step is on disk before next model call" non-deterministic).

## Fixes outside the brief

- `storage/database.py` (phase 4): `import sqlite_vec` made pyright strict fail wherever the optional extra is absent (CI runs `uv sync --locked` with no extras; the local venv had it by accident). Switched to `importlib.import_module`, same for `fastembed`. Worth confirming CI was not already red at HEAD.
- pydantic-ai pinned `~=2.77.0` (ADR 0003 asks for minor pinning).
- Existing tests that stood in for "a future migration 0002" now use 0003; `test_vault` duplicate-id test rewritten for the new behaviour.

## Concerns / deviations (honest list)

- **Collection membership lives only in SQLite** (frontmatter carries no collection). Losing the DB loses filing, never notes. Documented in architecture doc. Alternative (collection id in frontmatter) would make delete/restore rewrite N files.
- **Model profiles come only from env** (`STUDIOLO_FAST_PROVIDER/MODEL/BASE_URL`) plus keychain key. The brief said "settings/env"; there is no settings store yet. A real settings table + `settings.*` actions is the natural part-B/Settings-screen follow-up.
- **`capture.submit` is ui + cli only** (not agent). An agent-initiated capture would be gated into an approval, which is the intended shape, but was not requested.
- **Private/loopback targets fail asynchronously.** I removed the literal-IP check at submit because the acceptance fixture is a loopback URL and loopback may only be allowed via the injected fetcher. `file://`, non-http(s), credentials and malformed URLs still fail fast at submit; a private IP becomes a `failed` capture with an error.
- **History rows are written by every `write_note` path** (create, update, duplicate, accept) but not by trash/restore (no content change) or the reindex id rewrite / external edits.
- Failed captures are visible via `capture.get` / events, but the review inbox lists drafts only (no "failed capture" item kind yet).
- No "restore a version" action yet (history is listable; bodies are stored).
- Vector ranking is brute-force Python over chunk vectors (fine for a personal vault; sqlite-vec path left for later). `fastembed` was only exercised through a stand-in embedder, never a real model download.
- `contracts/library.py` is 313 lines (just over the ~300 guide); all other new files are under 250. `tests/test_hardening.py` (481) is pre-existing.
- Part B UI not started; no `impeccable detect` run (no UI changed). The dev-proxy path is unchanged and still tested.

## Unresolved questions

- Should Settings (profiles, embedding model) be a DB-backed store in part B, or stay env-driven until the Settings screen?
- Should the review inbox also surface failed captures as items (UX spec section 4 lists them)?

## Review fixes (after code review)

Backend only; `backend/openapi.json` and `frontend/src/api/generated` regenerated via `pnpm export-openapi`, no other frontend file touched. Checks run: ruff format/check clean, pyright strict 0 errors, import-linter 2 kept, pytest 212 passed at 94.14% coverage.

| # | Fix | Where / test |
|---|---|---|
| 1 | Vault is the source of truth for collections. `collection: <name>` is frontmatter; `sync_from_meta` resolves it case-insensitively and creates the collection when missing, so reindex rebuilds collections + membership. Rename / delete / restore rewrite affected notes (live and trashed) via the new `VaultService.update_meta` in one transaction (delete strips the key; trashed member list stays in SQLite; restore re-adds). New notes go to `notes/<slug>.md`; paths never move on re-file. | `test_review_fixes.py`: rename/delete/restore, trashed members, wiped DB rebuilt, case-insensitive names. Note: a hash read before a rename is now stale (file changed), which is correct CONFLICT behaviour. |
| 2 | Total 30 s monotonic deadline across hops and the body loop (10 s per socket op) | slow-drip test |
| 3 | Any `Content-Encoding` other than identity/absent is refused before decoding | 20 MiB gzip bomb fixture |
| 4 | Prompt: URL and title inside `<untrusted_source>`; `</untrusted_source` (any case/spacing) defanged | `build_prompt` test |
| 5 | `DraftInput.source_url` http(s) only; `run_id`/`snapshot_id` now come from `CallerContext` (new fields); mismatching payload claims are rejected, payload URL is replaced by the snapshot's URL | draft trust test |
| 7 | Embedding moved out of the write transaction: `kernel.EmbeddingWorker` fills vectors after commit (note.written/restored events + start-up sweep; read, embed with no tx, short write guarded by unchanged text). Existing hybrid tests now call `drain()`. | gated-embedder test: a second note is written while the model is blocked; stale-vector-after-edit test |
| 8 | `library.notes.restore_version(id, version, expected_hash)` (ui+cli); history gained a `reason` column ("restored from v<n>") | restore test incl. stale hash and missing version |
| 11 | Worker start re-runs Distill for fetched pages with no draft and no run or a run stuck `running` (marked failed "interrupted by a restart"); failed runs are not retried | stuck-capture test |
| 12 | Anthropic profile passes `base_url` | profile test |
| - | Index cookie only when `Sec-Fetch-Site` is absent, `none` or `same-origin`; otherwise the page is served without a cookie | parametrized + live test |

Edited migration 0002 in place (history `reason` column) since it has not shipped. Collection descriptions are not in the files, so a wiped database restores names and membership but not descriptions.

Findings 6, 9, 10, 13, 14 not touched (6 is the UI agent's; vector scan, restore-path conflict, importlib change and file length stay as noted above). The `studiolo serve` process I had left running on :8000 was stopped so it cannot collide with the UI agent's e2e run (Playwright needs that port free).
