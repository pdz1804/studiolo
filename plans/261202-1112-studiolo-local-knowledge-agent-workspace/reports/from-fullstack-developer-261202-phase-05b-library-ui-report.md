# Phase 05 part B: Library UI report

Status: DONE_WITH_CONCERNS. `pnpm check` (212 pytest, 28 vitest, build, drift), `pnpm e2e` (13 pass, 1 skip) and `pnpm design-check` all exit 0.

## Built (frontend/src)
| Area | Files |
|---|---|
| API seam | `api/client.ts` (ApiError, `act`/`actOk`: 202 approval surfaced, Problem codes), `api/actions.ts` (typed actions) |
| Shell | `app/shell.tsx` (cover sidebar Main/More, topbar search, capture, red To review count, Ctrl K), `app/router.tsx`, `app/use-live-events.ts` (EventSource, named topics, closes on unmount) |
| Library | `features/library/*`: rail (collections new/rename/delete+Undo, tags, unfiled), list (search, sort recent/created/title, tag filter, snippets), reader (Note/Details/History, Edit, Duplicate, Delete+Undo, restore version), editor (expected_hash frozen at open, CONFLICT message + Reload latest), URL-state search params |
| Review | `features/review/review-inbox.tsx`: drafts, run line, "From the web, untrusted", Accept (collection pick) / Reject, pending-approval shown honestly |
| Capture | `features/capture/*`: topbar form, live strip (SSE + 4 s poll fallback), toasts |
| Trash | `features/trash/trash-page.tsx`: Restore, Delete forever with confirm |
| Palette | `features/palette/palette.tsx`: search.query notes, collections, actions, combobox/listbox keys |
| Settings | read-only system.info + health; Board/Chat/Agents = honest "arrives in a later phase" |
| UI | toast (always-mounted aria-live region, 8 s Undo), safe Markdown renderer (no HTML, http(s) links only), tag, format helpers, `shell.css`/tokens |

## Tests
- vitest 28: list, reader (Details fields, delete+Undo, Keep it, Duplicate, 404, restore version), edit conflict, trash, markdown safety, capture flow with fake EventSource.
- e2e (real backend): collection -> note -> edit -> search with and without diacritics -> delete -> Undo -> delete -> restore from Trash; Ctrl K; edit conflict; capture of loopback shows failure status.
- Existing smoke/router tests updated (two navs "Main" and "More"; health moved to Settings).

## Infra changes (frontend only)
- e2e backend port is `STUDIOLO_API_PORT` (default 8765 in playwright config, 8000 in vite for `pnpm dev`), so a running `studiolo serve` on 8000 no longer collides. Specs read the same variable.
- e2e data dir is now a fresh `mkdtemp` per run. The old fixed `%TEMP%\studiolo-e2e` made `library.notes.create` return `internal error` (stale DB from an earlier schema); worth a look backend-side (should that be a clear migration error?).
- `pnpm biome check --write` applied across frontend (incl. backend agent's e2e/config files, formatting only).

## Screens (looked at, layout fixed)
`reports/screens-05b/`: library, reader-details, reader-history, review, trash, search-diacritics at 1440 and 390. Fixed after viewing: horizontal overflow in review list, truncated sort select, raw UUIDs (shown as 8 chars, full id in Details), raw Markdown in snippets, mobile nav hiding Board/Chat/Agents, Trash table overflow on mobile (now stacked cards), red margin rule hidden behind the rail.

## Concerns / backend needs
1. **Capture -> draft e2e skipped.** Loopback fetch needs `HttpFetcher(allow_private=True)` and a model; both exist only in code. Needed: an e2e-only switch (env var read only by a test entrypoint, never by `serve`) for a fake fetcher plus fake model. Covered meanwhile by the vitest capture flow; real e2e proves submit -> SSE/status -> "failed" for a blocked address.
2. No "accepted at" field on `NoteDetail`; Details shows Captured (snapshot fetched_at), Created, Updated. Add `accepted_at` if wanted.
3. "due-less" sort has no meaning on notes; sorts offered are updated/created/title (the API's three).
4. No note events (`note.created/updated/trashed`) are emitted, so a second tab or agent write to a note is not live in the list; UI refetches on collection/review/capture events and after own writes. Suggest emitting `note.*` topics (add to `EVENT_TOPICS`).
5. Pending approval after Accept has no UI to decide it yet (no approvals screen); the Review pane says it is held and shows the approval id.
6. Biome reports 6 CSS `noDescendingSpecificity` warnings (not errors). `design-check` advisory flags the ô-li grid background: intentional per DESIGN.md.
7. A throwaway seeded stack is still running: backend `127.0.0.1:8766` (home `%TEMP%\s05b-home2`, serves the built UI). Kill when done. Seed script is outside the repo.

Phu Nguyen — HCMC, VN

Status: DONE_WITH_CONCERNS
Summary: Library, Review, Capture, Trash, palette and shell are built on the generated client; check, e2e and design-check pass; screenshots reviewed and fixed.
Concerns/Blockers: capture->draft e2e needs a backend test switch (see 1); items 2 to 5 are optional backend additions.

## Review fixes

Gates after the fixes: `pnpm check` exit 0 (216 pytest, 47 vitest, drift green, biome 0 warnings), `pnpm e2e` 16 passed, `pnpm design-check` exit 0.

| # | Fix |
|---|---|
| 1, 7 | `ui/toast.tsx`: queue. Undo toasts are kept (max 4) and plain toasts (max 2) stack under them, never replacing them. The live region holds only the newest message text; buttons sit outside it. |
| 2 | Timer pauses on hover and focus-within. After Delete focus moves to the next list row (or the list heading), waiting until the removed row is gone. Ctrl+Z runs the latest Undo unless focus is in a text field. Message: "Moved to Trash. Undo with Ctrl+Z or from Trash." |
| 3 | `note-editor.tsx`: `useBlocker` guard asks "Discard changes?" (in-app alertdialog) on list, rail, palette, tabs, Cancel and route changes. Own `beforeunload` handler while dirty (router memory history has none). On CONFLICT: Copy my text, Save as a new note, Reload latest. The base hash stays frozen at open. |
| 4 | Undo never navigates; it toasts "Restored" with an Open button. |
| 5 | Delete clears the selection first, then drops the `["note", id]` query, then refetches. No "no longer exists" flash. |
| 6 | Capture polling stops after 2 min with "Fetched, waiting for a drafting model (Settings)"; one request per capture at a time; stale answers ignored; a late event can revive it. |
| 8 | `ui/tabs.tsx`: real ARIA tabs (roving tabindex, arrows, Home, End). |
| 9 | Palette: `aria-expanded` follows results, `aria-autocomplete="list"`, active option scrolls into view, backdrop click closes, short ids. |
| 10 | Deterministic loopback-capture e2e (submit accepted, then "failed"). Real capture-to-draft e2e in project `capture-e2e`: `backend/tests/e2e_server.py` (test-only, refuses a STUDIOLO_HOME outside the OS temp dir, loopback fetcher plus scripted draft model injected in code, `serve` untouched), fixture page from `e2e/global-setup.ts`, own UI build, cookie auth. `backend/tests/test_e2e_server.py` asserts default `create_app()` uses `HttpFetcher(allow_private=False)` and the temp-dir refusal. |
| 11 | `replace: true` for q/sort updates. |
| 13 | "Showing the first N of T notes" when the list is cut off. |
| 14 | SSE: refetch on every (re)open; when the browser gives up (readyState CLOSED) a "Live updates stopped" notice shows and the library polls every 10 s. |
| 15 | Per-run temp homes (main and capture) are removed when the run ends (verified: none left). |
| 16 | Reordered/renamed CSS so biome reports no warnings. |
| 17 | History split into `note-history.tsx`. |

New tests: toast queue/pause/Ctrl+Z, tabs keys, editor guard and conflict options, capture stall and one-read-per-capture, stream status, list truncation, restore-version; e2e for focus after delete + Ctrl+Z + Open, unsaved-changes prompt, capture-to-draft-to-accept.

Screens re-taken at 1440 and 390 and looked at: library, details, history, review, trash, search, plus new `editor-discard` and `toast-undo`. Layout fine; the Undo toast floats over the footer text by design.

Remaining: item 12 (Markdown edge cases) not done, as agreed. The seeded demo server on `127.0.0.1:8766` (home `%TEMP%\s05b-home3`) is still running; kill it when done.

Phu Nguyen — HCMC, VN
