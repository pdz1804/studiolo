# Phase 06: Board report

Status: DONE_WITH_CONCERNS. Backend (265 pytest, 94.5 % coverage), pyright strict, ruff, import-linter, OpenAPI drift, vitest (84), biome (0 errors, 0 warnings on `frontend` + `scripts`), tsc, build and `pnpm design-check` (0 anti-patterns) all pass; `pnpm e2e` 25/25 (see Gates). Nothing committed or pushed.

## What the owner gets
| Area | Result |
|---|---|
| Tasks | id, ref `T-0001` (counter row, never reused), title, Markdown description, column inbox/todo/doing/review/done/blocked, priority must/should/could, due date, owner, checklist, linked notes, comments, history, `version` |
| Board | 6 timetable-header columns, quick-add per column (`+` and `n`), dnd-kit drag, optimistic move, List view (search, column and priority filter, sortable headers, View/Edit/Delete rows), mobile = columns scroll sideways one at a time with snap |
| Keyboard | Alt+Left/Right = column, Alt+Up/Down = reorder, `aria-live` sentence for every move and every refusal, card keeps focus after it remounts, `n` new task, Esc closes the panel |
| Panel | all fields, quick Column select, checklist (add/tick/edit/remove), linked notes (links into the Library reader, link/unlink), comments, history, Edit (dirty guard + conflict recovery), Duplicate (opens the copy in edit), Delete with Undo toast and Ctrl+Z |
| Red pen | only: overdue (never for Done), Blocked card flag, agent proposals (strip at top of the board, card border + flag, box in the panel with Approve / Reject) |
| Focus | after a delete (panel or list row) focus moves to the neighbouring card or row, else the Board heading (e2e asserts it) |
| Trash | `library.trash.*` now lists, restores and purges tasks next to notes and collections |
| Notes | reader Details "Linked tasks" lists live tasks as links to the Board plus "Make a task from this note" |
| Palette | New task, Open Board, task search |
| Live | `task.*`, `approval.requested`, `approval.decided` on the outbox; SSE refetches the board; poll fallback covers it too |

## Files
Backend (new): `contracts/board.py`, `storage/migrations/versions/0004_board.py`, `modules/board/{__init__,order_key,store,task_actions,detail_actions,proposal_actions}.py`, `tests/test_board.py` (34), `tests/test_board_order_key.py` (9, some parametrised), `tests/e2e_board_agent.py` (test-only, see concerns).
Backend (wiring): `api/app.py` (register), `contracts/library.py` (`task` kind in the trash literals, typed `NoteDetail.linked_tasks`), `modules/library/trash_actions.py` (task rows via SQL union; restore/purge dispatch through the registry, no import of board), `modules/library/note_actions.py` (linked tasks join). `openapi.json` and the generated client regenerated with `pnpm export-openapi`.
Backend tests touched only so they stop pinning a revision: `test_kernel.py`, `test_hardening.py`, `test_migrations_and_cli.py` now use `head_revision()`; their fake migration is revision `9001` whose `down_revision` is filled from `head_revision()`. `api-auth.spec.ts` only checks the revision is 4 digits.
Frontend (new): `features/board/*` (`board-page`, `kanban`, `task-card`, `task-list`, `task-panel`, `task-editor`, `task-sections`, `proposal-strip`, `board-logic`, `board-search`, `queries`, `use-task-mutations`, `board.css`, `board-fixtures`, `board-logic.test`, `board-flow.test`, `note-links.test`), `ui/unsaved-guard.tsx`, `e2e/board.spec.ts`.
Frontend (wiring): `api/actions.ts`, `app/{router,nav-items,use-live-events,shell}.tsx/ts`, `features/trash/trash-page.tsx` (+ test), `features/library/note-details.tsx`, `features/library/note-editor.tsx` (see decision 6), `features/palette/palette.tsx`, `e2e/smoke.spec.ts` (Board is no longer the placeholder page, now checks Chat), `e2e/api-auth.spec.ts` (head revision 0003), `package.json` / lockfile (`@dnd-kit/core`, `@axe-core/playwright`).
Phase file `phase-06-board.md` left at `in-progress`: `plan.md` (lead-owned) still says In Progress, so the lead flips both together.

## Decisions
1. **`order_key`** is a base-62 ASCII-ordered fraction (`0.d1d2...`), compared with plain string order in Python and in SQLite BINARY collation. Keys never end in `0`. `between(lo, hi)` handles both open ends and adjacent keys. The **server** computes keys: `board.tasks.move {id, column, before_id?}` finds the neighbours under the write lock, so two racing clients cannot produce equal keys. A key longer than 16 characters, or equal neighbours, rebalances that column to evenly spaced short keys inside the same transaction. Tested: 300 inserts into one gap, 500 random inserts, 120 moves into one gap, forced long and equal keys.
2. **Version, not hash.** (Consequence handled: the editor sends only the fields the owner changed, so saving a title never re-sends the old column and cannot undo a drag or an approved move made while the form was open; vitest asserts the body has no `column`.) `update` takes `expected_version` and bumps it. Move, checklist, comment and link edits do **not** bump it, so dragging a card or ticking a box never makes an open edit form conflict. An update that can move the card (column select in the form) still goes through the same key logic.
3. **Author is never in a payload.** Comments and history take `user` or `agent:<actor>` from the `CallerContext`; a forged `author` field is ignored (tested).
4. **Agent surface** gets reads, `create`, `move` and `comments.add`; MCP gets reads, `create`, `move`; everything else is UI/CLI only. Agent writes use the existing gate unchanged (agent surface or tainted = pending approval). `create` and `move` are `idempotent` so a retried agent call with one key holds one approval. Approving runs once through `approvals.decide`; second approve gives `approval_already_decided`.
5. **Stale proposals.** If the task was trashed or purged after the agent asked, Approve fails with NOT_FOUND, the whole decide transaction rolls back and the proposal stays pending, so Reject is always available (tested; UI says "That task is gone... Reject it to clear it"). Move carries no version on purpose: an agent proposal is intent ("to Doing"), not a patch.
6. **Reuse, not fork.** The dirty guard and the conflict recovery lived inside `note-editor.tsx`. They are extracted to `ui/unsaved-guard.tsx` (`useUnsavedGuard`, `DiscardPrompt`, `ConflictNotice`), and the note editor now uses them (its 4 guard/conflict tests and the library e2e are the regression net). Toast with Undo and Ctrl+Z, `Markdown` and the `Tag`/`.btn` styles are the existing ones.
7. **Trash.** Tasks are listed with a SQL union in `library.trash.list`; restore and purge call `board.tasks.restore|purge` through `run_in_uow` on the registry spec. The `kind` literals gained `task`. No module imports another (import-linter KEPT, 2 contracts).
8. **Purge cascades.** FK `ON DELETE CASCADE` from checklist, comments, links and history to `tasks`, and from `task_notes` to `notes`. Verified a vault reindex keeps links (the notes upsert is `ON CONFLICT DO UPDATE`, not replace).
9. **Proposals** come from one read, `board.proposals.list` (UI/CLI only), built from pending approvals whose action starts with `board.`; the backend writes the sentence ("move T-0117 to Doing"), the UI shows "Agent wants to ...". Agents cannot read other agents' proposals.
10. **dnd-kit** with `MouseSensor` (6 px) and `TouchSensor` (250 ms press), no `KeyboardSensor` (Alt+arrows are the keyboard path), no sortable package. Drops are placed by pointer position (`pointerWithin`, rectangle fallback). The card is one real `<button>` stretched over the card, so there is no nested interactive role (axe clean).
11. **Overdue** is computed against the local calendar day; Done is never overdue; due dates are plain `YYYY-MM-DD` and never shifted by timezone.

## Gates
| Gate | Result |
|---|---|
| ruff format/check, pyright strict, import-linter | clean; 2 contracts kept |
| pytest + coverage | 265 passed, 94.46 % (floor 80) |
| biome | `biome check frontend scripts`: 0 errors, 0 warnings (root `pnpm lint` is blocked by another agent's worktree, see concerns) |
| tsc, vitest, vite build | clean, 84 tests (14 files), built |
| OpenAPI drift | up to date |
| `pnpm design-check` | 0 anti-patterns (2 advisory notes, both pre-existing: ô-li grid, concept file colour) |
| `pnpm e2e` | 25 passed, 0 failed (board.spec: 9 tests) |

e2e covers: a pointer drag and a keyboard move persist across reload (focus stays on the card, second Alt+arrow works); Alt+Up/Down reorder and persist, edge refusal spoken; agent proposal appears live without reload on strip, card and panel, Approve moves the card once and survives reload, Reject moves nothing; panel edit/checklist/comment/linked note both directions/duplicate/delete+Undo/Trash restore; stale edit from a second tab gives the conflict notice and Save as a new task; unsaved-edit guard (link and Esc); List filter/sort/View/Esc/row Delete+Undo; `n` and Esc; axe (wcag2a/2aa/21a/21aa) on the Board, the open panel, the edit form and the List.

## Screens (looked at, fixed)
`reports/screens-06/`: board, board-full, proposal-strip, list, panel, panel-bottom, panel-proposal, panel-edit at 1440 and 390. Fixed after viewing: list toolbar was inheriting the Library's `.list-tools` rule (renamed), row actions wrapped to two lines in the table, linked-note id and title ran together, Unlink fell to its own line. Seeded demo data and the throwaway server (port 8791) are removed.

## Concerns / open items
1. **`pnpm check` cannot finish at the root right now, through no change of mine.** Biome's root `check .` stops with "nested root configuration" because `D:\FPT\Demo\studiolo\.claude\worktrees\agent-ac7b575b94f78cb9a\biome.json` (another agent's live worktree) is picked up. Suggested fix, not applied (shared file): add `"!!.claude"` to `files.includes` in `biome.json`, or remove finished worktrees. I ran every other `check.mjs` step by hand and biome on `frontend scripts`.
2. **e2e ports are shared across worktrees.** A second agent's `vite preview` held port 4173 while I ran; one `pnpm e2e` run failed wholesale for that reason and the rerun after the port freed up passed. Worth giving worktree runs their own ports.
3. **Added a test-only file outside my list:** `backend/tests/e2e_board_agent.py`. The browser only reaches the ui surface, so the proposal e2e runs this in a second process on the same throwaway home (it refuses a home outside the OS temp dir, reusing `require_temp_home`) and files an agent move; the server's DB poll delivers the events. It has a pytest in `test_board.py`. Also edited `smoke.spec.ts`, `api-auth.spec.ts` and three backend migration tests because the head revision and the Board page changed.
4. **MCP writes are not gated** by `needs_approval` (it only checks agent surface or taint). `backend/src/studiolo/mcp/` holds only `__init__.py`, so no transport exists and nothing is reachable today. Hard precondition for phase 07: gate MCP writes before mounting any MCP transport; until then `board.tasks.create|move` on the MCP surface would run without approval, which conflicts with AGENTS rule 5.
5. **board spec runs serially** (`describe.configure({mode:"serial"})`): the tests share one live board, and refetches caused by another test re-rendered the board mid-drag so the drop target was never registered. The board now freezes its rendered list while a card is held (refreshes land after the drop), which also protects a human drag from an agent writing at the same moment; serial mode stays for the shared data.
6. **Migration order.** The board migration is revision `0004` with `down_revision = "0002"` for now (no 0003 exists on this branch, and the branch must stay runnable). At merge it must become `down_revision = "0003"` (capture failures first, settings/model profiles then 0005), as the coordinator said.
7. **Comment author is `agent:<actor>`, not `agent:<run>`.** The author comes from `CallerContext.actor`; the approval replay rebuilds the caller without `run_id`, so the run cannot be recovered after approval. Phase 07 should put the run in `actor` or persist `run_id` with the approval.
8. History entries have no id, so React keys are `time-kind-detail`. Two identical entries in the same millisecond would share a key (harmless).
9. The board loads up to 500 tasks and shows "Showing the first N of T tasks" when cut off. Trash dispatch now passes `approved=True` to the inner registry call so it can never open a second approval.
10. Docs: `docs/system-architecture.md` not updated for the board tables and the `task.*` topics.

Phu Nguyen — HCMC, VN

Status: DONE_WITH_CONCERNS
Summary: Phase 06 Board is built end to end (tasks, fractional ordering, Kanban + List, panel, agent proposals through the approval gate, Trash and notes relations, live events). All gates pass except that root biome is blocked by another agent's worktree config.
Concerns/Blockers: see items 1 to 4 above (worktree biome.json, shared e2e ports, test-only agent helper file, MCP not gated).


## Review fixes

Follow-up on the code review of the Board lane (branch `lane/board`, after merging origin/main).

| Area | Fix |
|---|---|
| Input | Task title, checklist text and comment body are stripped and must be non-empty (`invalid_input` otherwise). |
| Move | A move that changes nothing returns the task unchanged: no version bump, no history entry, no `task.moved`. |
| Restore | A restored task goes back to its old `order_key` when no live card in the column holds it, else to the end of the column. |
| Approvals | `list_records(action_prefix=...)` filters in SQL; board proposals use the `board.` prefix instead of scanning every record. |
| Trash | `_run_registered` refuses with `SURFACE_NOT_EXPOSED` when the caller's surface is not served by the inner action. |
| MCP | MCP now reaches `board.comments.add`; MCP writes pend for approval on main (concern 4 above is resolved by main's gate). Tests cover create, move and comment each pending. |
| Drag | The drop position comes from the dragged card's translated box (centre y), so autoscroll no longer skews it. |
| Live region | A repeated identical message is announced again (cleared, then set on the next animation frame). |
| Panel | Esc and the close button hand focus back to the card only when the panel really closed, not while "Discard changes?" is showing. |
| A11y and polish | Header count line is no longer `role="status"`; the visual card body is `aria-hidden` since the open button's label says it all; "Act on: ..." titles are cut at 300 characters; dead `useTasksForNote` and `forNote` key removed. |
| Docs | `system-architecture.md` gains a Board section (tables, `task.*` topics, order keys, known debt: Library reads Board tables in SQL). `DESIGN.md`: blocked tasks join the red-pen list, board has six columns. |

Concern 10 above (docs) is now done.