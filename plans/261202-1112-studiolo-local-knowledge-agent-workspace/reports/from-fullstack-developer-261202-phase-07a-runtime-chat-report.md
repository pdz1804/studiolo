# Phase 07 lane A: Model Profiles, agent runtime, streaming Chat, Agents tab

Branch `worktree-agent-abd5b51423a151dfb` (origin/main merged in, 7C included). Not pushed.

## Gates (final)

| Gate | Result |
|---|---|
| ruff format/check, pyright strict, import-linter | clean, 2 contracts kept |
| pytest + coverage | 272 passed, 1 skipped, 93.08% (floor 80) |
| biome (0 errors, 0 warnings), tsc, vitest | clean, 71 tests |
| vite build, OpenAPI drift | pass |
| `pnpm e2e` (ports 8775/8777/8778, preview 4175) | 20 passed |
| `pnpm design-check` | 0 anti-patterns |

`library.spec.ts` "a stale edit..." failed once in a full run and passed on rerun (not touched by this lane).

## What shipped

- **Profiles**: table `model_profiles` (migration `0005_settings`); `profiles.*` actions (list, save, delete, key.set, key.clear, test) on ui+cli only; providers anthropic, openai, google, ollama, openai_compatible. Resolution DB then `STUDIOLO_<NAME>_*` env then none. Keys only via `keyring` (one entry per provider); responses show `key_set`. Test connection returns plain words and scrubs the key. Distiller factory now reads the `fast` profile (wired in `api/app.py`, `pipeline.py` untouched); an unset profile keeps capture at "waiting for a drafting model" and the strip links to Settings.
- **Agents**: `AgentSpec` YAML; System in `backend/src/studiolo/system/agents/` (Distiller, Librarian, Planner), Yours in `vault/.studiolo/agents`, trash folder `agents-trash`. `agents.*` actions: list, save, duplicate, delete, restore, set_enabled. State table `agent_state` (migration `0006_chat`).
- **Tool adapter** (`agents/tools.py`): agent-surface actions become tools via `invoke`; writes return "waiting for approval, NOT done"; never `approved=True`. Taint: tool results with `tainted: true` mark the run and the thread (sticky); later calls carry the flag (approval row `tainted=1`); dangerous tools are hidden and refused. `SearchHit.tainted` added so search snippets are flagged too.
- **Chat**: `chat.threads.*` actions (create, list, get, rename, delete, restore) plus `POST /api/chat/{thread}/stream` (`run_stream_native` -> recorder -> `transform_stream` -> SSE, `sdk_version=7`). History is server-held; the client sends only its newest message. Answers store sources (`[n]`) and run id; run steps recorded live.
- **UI**: Settings profiles panel (dirty guard, key never shown); Chat (thread rail with rename, delete + Undo toast, restore; AI SDK `useChat`; `@`/`/` combobox pickers, IME-safe Enter; citations link to `/library?note=`; run trace with Approve/Deny); Agents & skills (real ARIA tabs, list, detail, builder with dirty guard, duplicate, delete + Undo, on/off, Test run). Skills tab is an honest empty state.
- Screenshots (1440 and 390) in `reports/screens-07a/`; fixed list indentation, mobile row overlap and a clipped JSON block after viewing them.

## Decisions

1. Writes are **not** pydantic-ai deferred tools. The tool calls `invoke`, gets a pending approval and returns that to the model; the run continues. Approving happens only through `approvals.decide` (no second approval channel via the stream body). Deferred results would have forced `DeferredToolResults` on the next turn.
2. Taint is per thread (history is server-held, so untrusted text carries into later turns).
3. Chat model must stream: the scripted-model helper `streaming_model` exists for that; test proves the first frame arrives before the model is released (threading.Event gate, live uvicorn).
4. The stream route is not a registry action (it returns a live stream) and is `include_in_schema=False`.
5. Keys are one keychain entry per provider, not per profile (matches the existing `studiolo set-key`).
6. Test run on an agent opens a real chat thread (no non-streaming run path).

## Merge items for the controller

- **Migrations**: mine are `0005_settings` (down_revision `"0002"` for now; relink to the board revision) and `0006_chat` (down `"0005"`). Tests use `head_revision()`; e2e no longer pins a revision.
- **Two revisions, not one**: this lane adds 0005 and 0006 (0006 holds agent_state and chat tables). Relink both when 7B/lane 6 land; migration tests use `head_revision()` so they follow.
- **7C caller model**: the tool adapter passes `tainted` in `CallerContext` on `invoke`; `kernel/approvals.py` stores it on the approval row; `approvals.decide` replays with the row's surface, actor and tainted, so an approved `library.notes.create` from a tainted run is stored `tainted` (read from `system_actions.decide` and `note_actions`; asserted for the approval row in `test_chat_runtime`).
- **Planner** grants `board.tasks.create`, a guess. Rename to lane 6's real action name in `system/agents/planner.yaml`. Missing grants are listed as "not connected yet" and skipped, so nothing breaks meanwhile.
- **Trash page**: threads and agents have their own Recently deleted lists and Undo; lane 6's Trash UI could list them too (`chat.threads.list.trashed`, `agents.list.trashed`).
- Shared-file edits, all small: `api/app.py` (router, registration, `model_resolver`, DB-backed factory), `kernel/kernel.py` (`model_resolver` attribute), `contracts/library.py` + `search_actions.py` (`SearchHit.tainted`), `pyproject.toml` (+`google` extra, so `uv.lock` changes), `app/router.tsx`, `nav-items.ts`, `use-live-events.ts` (topics + refresh), `api/actions.ts`, `settings-page.tsx` (one component), `capture-form.tsx` (an "Open Settings" link), `vite.config.ts` + `playwright.config.ts` (`STUDIOLO_PREVIEW_PORT`, default 4173; also sets `STUDIOLO_UI_PORTS` for the production backend), `tests/conftest.py` (autouse in-memory keyring, `LiveServer` takes a resolver), `tests/helpers.py` (`test.dangerous`).
- `package.json` for the frontend gained `ai@^7` and `@ai-sdk/react@^4` (lockfile changes).

## Concerns

- Disabling the Distiller is not offered (it runs on capture; its toggle is hidden) and `capture` does not read `enabled`.
- Palette (Ctrl K) has no agent/chat entries yet.
- Two simultaneous streams on one thread would overwrite each other's stored history (not guarded).
- Citations map the n-th on-screen answer to the n-th stored answer; reload makes this exact.
- The sibling lane shares the session scratchpad: a script of mine was overwritten once by a same-named file, so use unique names.

Status: DONE_WITH_CONCERNS

## Review fixes

Every item from the code review is closed, each with a test (`backend/tests/test_review_fixes_runtime.py`, `test_chat_runtime.py`, and vitest files beside the code).

| Item | What changed |
|---|---|
| H1 | Agent ids are validated as ids in every agent action input; `move_to_trash` and `restore_from_trash` also assert the resolved path sits directly in the agents or trash folder. `agents.restore {"id": "../../x"}` is refused and moves nothing. |
| H2 | `RunDeps.sources` is a number-to-note map seeded from the thread's saved sources, so [1] keeps its meaning on a follow-up turn. |
| H3 | A switched-off Distiller skips the run. The capture fails with step `distill`, code `distiller_off` and a plain reason; the page text stays stored and Retry resumes drafting once the owner turns it on. |
| H4 | `CapturePipeline`'s default model comes from the profile store (`build_model`), so `studiolo capture` honours Settings. |
| M1 | Chat errors become one plain sentence (`plain_failure`) in the SSE error frame and `runs.error`; the raw error is only logged. The fallback wording is now "The model call failed (X)." |
| M2 | A second stream on a thread with a running chat run is a CONFLICT. The check and the insert share one write transaction; a run older than 10 minutes counts as a crash leftover and does not block. |
| M3 | The tool adapter reads `deps.tainted` in the worker, right before `invoke`. |
| M4 | The `tools.py` comment now says tainted runs keep write tools, every agent write waits for approval, and DANGEROUS tools are hidden. |
| M5 | `agents.save` strips and validates name, instructions and skills in the input model, checks the profile against the id pattern and the known profile names, and turns a late `ValidationError` into INVALID_INPUT. |
| M6 | The message log is `aria-live="off"` with `aria-busy` while streaming; the existing status line announces "Answer finished." once, on the end of a turn. |
| M7 | `pairAnswers` pairs stored answers with on-screen messages by message id (streamed ones take the unmatched stored answers in order). A failed turn drops its partial bubble; a stopped answer stays, is marked "not saved" and is skipped when pairing. |
| L1 | The missing-keychain warning is logged once; store and clear errors name `STUDIOLO_<PROVIDER>_API_KEY`. |
| L2 | The run log already clips every step detail to 2000 characters; a test now pins it. |
| L3 | If saving the user message fails, the run row is finished as failed. |
| L4 | A saved answer lists only the notes it cites with [n]. |
| L5 | "Remove the key" follows the provider selected in the form. |
| L6 | A hint says the key is sent to the base URL typed. |
| Gap: palette | Ctrl K offers New chat (starts a Librarian chat), Open Chat and Open Agents. |
| Gap: Trash | The Trash page lists trashed notes, collections, chats and agents with Restore (`features/trash/trash-rows.ts` holds the union: a module adds its list, its restore call and a label). Chats and agents have no delete-forever action, so that button is hidden for them. |

Merge with `origin/main` (7B failed captures):

- Conflicts were limited to tests (`e2e_server.py` now combines the fail-once drafting model with the profile resolver, migration test revisions take `0099`), `api-auth.spec.ts` and the generated API client, which was regenerated.
- Migration chain: main now has `0003_capture_failures` and this lane's `0005_settings` also pointed at `0002`, which made two heads. `0005` now follows `0003` so the history has one head and the gates pass. This is a deviation from "leave 0005 as is"; the controller still relinks `0005` to the board migration `0004` at merge.
- The existing missing-key capture test now expects the Settings message, because the profile store is the default.
- Not touched: the agents page, so `screens-07a/agents-list-390.png` is not retaken.
- A stray, uncommitted Board-lane edit to `DESIGN.md` and `docs/system-architecture.md` was found in this worktree before the merge. It was set aside as a patch outside the repo, not committed here.

Gates (from the worktree root, e2e on ports 8775, 8777, 8778 and preview 4175): `pnpm check` passed (ruff, pyright strict, import-linter, 308 pytest at 93% coverage, biome, tsc, 89 vitest, build, openapi drift); `pnpm design-check` exit 0 (4 advisory notes, all in the concept file); `pnpm e2e` 22 passed.

Status: DONE
