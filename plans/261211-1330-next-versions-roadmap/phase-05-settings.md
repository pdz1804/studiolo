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

| # | Task | Files and areas | Proved by | Flags | After |
|---|---|---|---|---|---|
| 1 | Every colour comes from a token, including the brand label | `ui/tokens.css`, `ui/shell.css`, every `features/*/*.css` | vitest guard: no hex, `rgb(` or named colour in any CSS file except `tokens.css`; `pnpm design-check` | | |
| 2 | Saved look: theme, ink colour, title font, text font, text size, spacing, grid paper; the server writes the theme into the page it serves | `modules/` settings actions, `api/static.py`, `contracts/` | `test_appearance.py`: saved, read back, survives a restart of the server; the served page carries it | O | |
| 3 | Four themes (Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen dark) as token sets; every font bundled with Vietnamese subsets; `DESIGN.md` and `AGENTS.md` drop "light only" in the same PR | `ui/tokens.css`, `ui/fonts.ts`, `frontend/package.json`, `DESIGN.md`, `AGENTS.md` | vitest: every text and background pair in every theme is 4.5:1 or more; "Quản lý ghi chú" renders in every font with no fallback (Playwright font check) | | 1 |
| 4 | Models section from `SettingsModels.dc.html`: providers and keys, which profile does what, how much to think, show thinking in chat | `features/settings/`, `agents/profile_store.py`, `contracts/profiles.py`, next migration (how much to think is a profile column; show thinking is an app setting) | `test_profiles_settings.py`; vitest; a chat with thinking hidden shows no thinking box | O, M | 2 |
| 5 | Appearance section from `SettingsAppearance.dc.html` with live preview | `features/settings/appearance-page.tsx`, the section list in `features/settings/settings-page.tsx` | vitest; Playwright: change theme, every screen restyles at once, restart, still applied | | 3, 4 |
| 6 | Tool check score saved by `pnpm tools:index`; Agents & tools section from `SettingsAgents.dc.html`: every tool's id, description and the saved score | `backend/evals/tool_check.py`, new score file in `system/`, a read action, `features/settings/agents-page.tsx`, the section list | `test_eval_output.py`; vitest | O, T | 5 |
| 7 | Usage and storage: tokens per week or month by kind of work from `runs`; sizes of vault, attachments and database; Backup; a monthly token limit that refuses new runs with a plain message and a way to raise it, and never stops an answer already streaming | `agents/run_store.py`, `modules/chat/stream.py`, `agents/headless.py`, `agents/distiller.py`, a usage action | `test_usage.py`: totals equal a SQL sum over `runs`; at the limit a new chat, automation and capture are refused, a streaming answer finishes | O | 6 |
| 8 | Usage & storage and About sections from `SettingsUsage.dc.html` | `features/settings/usage-page.tsx`, `features/settings/about-page.tsx`, the section list | vitest | | 7 |
| 9 | Every screen in every theme | `frontend/e2e/themes.spec.ts` | Playwright with axe colour contrast on all screens in four themes; screenshots kept as CI artifacts and looked at before release | | 5, 8 |
| 10 | Release v0.5.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.5.0.md`, this file | "Done when" in the installed app | | 1-9 |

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
