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
