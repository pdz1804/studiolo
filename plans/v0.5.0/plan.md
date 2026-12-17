---
title: "v0.5: Settings that cover the whole app"
release: v0.5.0
status: ready
---

# v0.5: Settings that cover the whole app

Scope, design and "Done when" for the release: [phase-05-settings.md](../261211-1330-next-versions-roadmap/phase-05-settings.md). This file holds the tasks only; GitHub issues hold their state.
Specs: [0001 cost, context window and auto-compact](../../docs/specs/0001-cost-context-and-compaction.md), [0002 message queue](../../docs/specs/0002-message-queue.md).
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
| 7 | Usage totals, CSV, storage and backup | `agents/run_store.py`, `contracts/`, a usage action | 6, 11 | `test_usage.py`: day, week, month and year totals equal a SQL sum over `runs` grouped by local time; split by kind of work (chat, automation, capture, summary) and by model; dearest chats listed; unknown cost is never counted as 0 and totals say how many runs they leave out; CSV rows (time, kind, model, tokens, cost) match `runs`; sizes and backup | O | #68 |
| 8 | Usage, storage and About sections | `features/settings/usage-page.tsx`, `features/settings/about-page.tsx`, the section list | 7, 12, 14 | vitest `usage-page.test.tsx`: period switch, splits, dearest chats; every amount labelled an estimate; "price unknown" links to the profile, plus "local, no charge" and "before cost tracking"; budget in money or tokens, with the note that a money budget can't count unknown amounts; CSV download | - | #69 |
| 9 | Check every screen in every theme | `frontend/e2e/themes.spec.ts` | 5, 8, 13, 15 | Playwright with axe colour contrast on all screens in four themes, including the context ring, its hover card and the queue; screenshots kept as CI artifacts and looked at before release | - | #70 |
| 11 | Record what every run cost | next migration, `test_migrations_and_cli.py`, `agents/run_store.py`, `modules/chat/stream.py`, `modules/chat/summary.py`, `agents/headless.py`, `agents/distiller.py`, `contracts/runs.py` | - | `test_run_cost.py`: every kind of run stores provider, model id, cache read and write, reasoning tokens, cost and price-data version; the cost is `RunUsage.cost` from pydantic-ai; no price gives an empty cost, never 0; old runs stay empty and read as "before cost tracking"; a stored cost never changes; upgrade keeps every row | M, O | |
| 12 | Own price and window size on a model profile | next migration, `test_migrations_and_cli.py`, `agents/profiles.py`, `agents/profile_store.py`, new `agents/model_prices.py`, `contracts/profiles.py`, `features/settings/profile-form.tsx` | 4, 11 | `test_profile_prices.py`: input, cached and output price and window size are saved; a run of a model genai-prices doesn't know gets `RunUsage.cost` from them through pydantic-ai's own calculation, a known model keeps the shipped price; the window size moves the compaction point; vitest on the form | M, O | |
| 13 | Context ring, cost on hover and the summary | `features/chat/composer.tsx`, new `features/chat/context-ring.tsx`, `features/chat/message-view.tsx`, `features/chat/chat.css`, `modules/chat/` (a read action), `contracts/chat.py` | 1, 11, 12 | `test_chat_usage.py`: chat cost equals the sum of its runs, summaries included; vitest `context-ring.test.tsx`; Playwright `chat-cost.spec.ts`: ring beside Send fills toward the compaction point; hover, focus or tap shows tokens, chat cost, model and opens the summary; hover or focus on an answer shows model, tokens in, cached, out and cost; no other numbers on screen | O | |
| 14 | Monthly budget | `agents/run_store.py`, `modules/` settings actions, `modules/chat/stream.py`, `agents/headless.py`, `agents/distiller.py`, `contracts/`, `features/chat/workspace.tsx` | 7 | `test_budget.py`: budget in money or tokens; warning at 80%; at 100% a new chat run asks first and runs after a yes; automation and capture runs are refused with a plain message until the owner allows going over; a streaming answer finishes; unknown cost counts for the token limit only; vitest on the question | O | |
| 15 | Queue messages while an answer is written ([spec 0002](../../docs/specs/0002-message-queue.md)) | `features/chat/composer.tsx`, `features/chat/workspace.tsx`, `features/chat/chat-logic.ts`, new `features/chat/message-queue.tsx`, `features/chat/chat.css`, `desktop/src-tauri/` (only if closing the window skips the page's close warning) | 13, 14 | vitest `message-queue.test.tsx` and Playwright `message-queue.spec.ts`: all 9 stories; at most 5; edit, remove, "Send now"; paused after Stop or a failure, while a question or approval waits (a question still holds the box), at the budget and after switching chats; each sent message is its own run with the agent and skill picked; closing with a queue asks first | - | |
| 10 | Release v0.5.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.5.0.md`, `plans/261211-1330-next-versions-roadmap/phase-05-settings.md` | 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15 | "Done when" in phase-05-settings.md, checked in the installed app | - | #71 |

## Task details

1. Every colour comes from a token, including the brand label
2. Saved look: theme, ink colour, title font, text font, text size, spacing, grid paper; the server writes the theme into the page it serves
3. Four themes (Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen dark) as token sets; every font bundled with Vietnamese subsets; `DESIGN.md` and `AGENTS.md` drop "light only" in the same PR
4. Models section from `SettingsModels.dc.html`: providers and keys, which profile does what, how much to think, show thinking in chat
5. Appearance section from `SettingsAppearance.dc.html` with live preview
6. Tool check score saved by `pnpm tools:index`; Agents & tools section from `SettingsAgents.dc.html`: every tool's id, description and the saved score
7. Usage and storage: tokens and estimated cost by day, week, month and year from `runs`, by kind of work and by model, dearest chats; CSV export; sizes of vault, attachments and database; Backup
8. Usage & storage and About sections from `SettingsUsage.dc.html`; where that design shows tokens only, spec 0001 adds money, periods and the budget
9. Every screen in every theme
10. Release v0.5.0
11. New `runs` columns and their migration. pydantic-ai already prices each request and run; there is no second price calculation
12. Manual prices, for a model genai-prices doesn't know, are added to its price data (`genai_prices.data_snapshot.set_custom_snapshot`; check it in the locked version), so pydantic-ai computes `RunUsage.cost` from them. Studiolo never multiplies tokens by a price itself; if the library can't take them, stop and record a decision. A stored cost is never recalculated. US dollars
13. The ring, the two hover cards and the summary view; numbers show only on hover, focus or tap
14. Monthly budget in money or tokens: warns at 80%, asks before new runs at 100%, never stops an answer already streaming
15. The queue lives in the app window, not the database; not kept after the app closes, no reordering, nothing sent to a chat that is not open
