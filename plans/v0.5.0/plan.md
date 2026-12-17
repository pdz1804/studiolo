---
title: "v0.5: Settings that cover the whole app"
release: v0.5.0
status: ready
---

# v0.5: Settings that cover the whole app

Scope, design and "Done when" for the release: [phase-05-settings.md](../261211-1330-next-versions-roadmap/phase-05-settings.md). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-8-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | Every colour comes from a design token | `ui/tokens.css`, `ui/shell.css`, every `features/*/*.css` | - | vitest guard: no hex, `rgb(` or named colour in any CSS file except `tokens.css`; `pnpm design-check` | - | #62 |
| 2 | Save the chosen look on the server | `modules/` settings actions, `api/static.py`, `contracts/` | - | `test_appearance.py`: saved, read back, survives a restart of the server; the served page carries it | O | #63 |
| 3 | Four themes with contrast and Vietnamese checks | `ui/tokens.css`, `ui/fonts.ts`, `frontend/package.json`, `DESIGN.md`, `AGENTS.md` | 1 | vitest: every text and background pair in every theme is 4.5:1 or more; "Quản lý ghi chú" renders in every font with no fallback (Playwright font check) | - | #64 |
| 4 | Models settings section | `features/settings/`, `agents/profile_store.py`, `contracts/profiles.py`, next migration (how much to think is a profile column; show thinking is an app setting) | 2 | `test_profiles_settings.py`; vitest; a chat with thinking hidden shows no thinking box | O, M | #65 |
| 5 | Appearance section with live preview | `features/settings/appearance-page.tsx`, the section list in `features/settings/settings-page.tsx` | 3, 4 | vitest; Playwright: change theme, every screen restyles at once, restart, still applied | - | #66 |
| 6 | Agents and tools section with the tool check score | `backend/evals/tool_check.py`, new score file in `system/`, a read action, `features/settings/agents-page.tsx`, the section list | 5 | `test_eval_output.py`; vitest | O, T | #67 |
| 7 | Usage, storage, backup and monthly limit | `agents/run_store.py`, `modules/chat/stream.py`, `agents/headless.py`, `agents/distiller.py`, a usage action | 6 | `test_usage.py`: totals equal a SQL sum over `runs`; at the limit a new chat, automation and capture are refused, a streaming answer finishes | O | #68 |
| 8 | Usage, storage and About sections | `features/settings/usage-page.tsx`, `features/settings/about-page.tsx`, the section list | 7 | vitest | - | #69 |
| 9 | Check every screen in every theme | `frontend/e2e/themes.spec.ts` | 5, 8 | Playwright with axe colour contrast on all screens in four themes; screenshots kept as CI artifacts and looked at before release | - | #70 |
| 10 | Release v0.5.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.5.0.md`, `plans/261211-1330-next-versions-roadmap/phase-05-settings.md` | 1, 2, 3, 4, 5, 6, 7, 8, 9 | "Done when" in phase-05-settings.md, checked in the installed app | - | #71 |

## Task details

1. Every colour comes from a token, including the brand label
2. Saved look: theme, ink colour, title font, text font, text size, spacing, grid paper; the server writes the theme into the page it serves
3. Four themes (Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen dark) as token sets; every font bundled with Vietnamese subsets; `DESIGN.md` and `AGENTS.md` drop "light only" in the same PR
4. Models section from `SettingsModels.dc.html`: providers and keys, which profile does what, how much to think, show thinking in chat
5. Appearance section from `SettingsAppearance.dc.html` with live preview
6. Tool check score saved by `pnpm tools:index`; Agents & tools section from `SettingsAgents.dc.html`: every tool's id, description and the saved score
7. Usage and storage: tokens per week or month by kind of work from `runs`; sizes of vault, attachments and database; Backup; a monthly token limit that refuses new runs with a plain message and a way to raise it, and never stops an answer already streaming
8. Usage & storage and About sections from `SettingsUsage.dc.html`
9. Every screen in every theme
10. Release v0.5.0
