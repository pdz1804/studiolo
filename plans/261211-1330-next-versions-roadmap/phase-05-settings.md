---
title: "v0.5: Settings that cover the whole app"
status: pending
priority: P2
---

Design: the five `design/Settings*.dc.html` files.

| # | Section | Contents |
|---|---|---|
| 1 | Models | Providers and keys, which model does what, how much to think, show thinking in chat |
| 2 | Appearance | Theme, ink colour, title font, text font, text size, spacing, grid paper, live preview |
| 3 | Memory | Already delivered in v0.4 |
| 4 | Agents & tools | Every tool with its id and description, and the score of the tool check |
| 5 | Usage & storage | Tokens per week or month by kind of work, a monthly limit, size of notes, attachments and database, backup |
| 6 | About | Version, updates, vault folder, health |

## Rules

- All four themes ship (owner, 2026-12-11): Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen (dark).
- All looks are sets of the same design tokens. No colour is written directly in a component, so a theme can't break one screen.
- Every theme passes the 4.5:1 text contrast check, and Vietnamese accents are checked in every font. All fonts ship with the app and work offline.
- `DESIGN.md` and `AGENTS.md` say "light only" today. Update both in the same change, because the owner asked for themes on 2026-12-11.
- Usage shows tokens, which the app already records for each run. It doesn't show money: prices change, and a wrong amount is worse than none.
- The monthly limit stops new runs and asks. It never cuts an answer in half.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| The desktop app gets a new port at every launch, so browser storage does not survive a restart | `desktop/src-tauri/src/sidecar.rs:19-23` | The chosen look is saved in the database (the settings table from v0.4). The server writes it into the page it serves, so the first paint already has it |
| Nine colours are written outside the tokens | `ui/shell.css` (7), `features/board/board.css` (2), the brand label (`DESIGN.md:332`) | Moved into tokens before any theme exists |
| The tool check's score is printed, never saved | `backend/evals/tool_check.py:69-111` | `pnpm tools:index` saves the score, date and question count in a small file next to the index; `pnpm tools:check` fails if the saved score is under 95% or counts other questions |
| A database backup already exists, CLI only | `cli/main.py:142`, `storage/migrate.py` | The Backup button reuses it |
| Every run stores its tokens and trigger, summaries included from v0.4 | `agents/run_store.py:28` | Usage reads `runs`, nothing new to record |

## Tasks

The task table is in [plans/v0.5.0/plan.md](../v0.5.0/plan.md); the GitHub issues it names hold each task's state.

Tasks 1 and 2 run side by side; so do 3 and 4. The Settings pages come one after another because each adds itself to the section list.

## Done when

- Changing the theme restyles every screen at once and survives a restart.
- Usage totals match the `runs` table.
- Screenshots of every screen in every theme are checked.
- Retested in the installed app.

## Risks

| Risk | Mitigation |
|---|---|
| The dark theme breaks a screen nobody opened | Task 9 visits every screen in every theme with axe |
| A font misses Vietnamese marks | Bundled subsets only; the font check in task 3 |
| The limit stops a run that is half done | The check runs only when a run starts |

Rollback: revert the task's commit. The default look stays Vở Ô Li, so a reverted theme task leaves the app as v0.4 drew it.
