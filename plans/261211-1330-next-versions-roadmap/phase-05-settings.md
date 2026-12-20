---
title: "v0.5: Settings that cover the whole app"
status: completed
priority: P2
---

Design: the five `design/Settings*.dc.html` files.

| # | Section | Contents |
|---|---|---|
| 1 | Models | Providers and keys, which model does what, how much to think, show thinking in chat |
| 2 | Appearance | Theme, ink colour, title font, text font, text size, spacing, grid paper, live preview |
| 3 | Memory | Already delivered in v0.4 |
| 4 | Agents & tools | Every tool with its id and description, and the score of the tool check |
| 5 | Usage & storage | Tokens and estimated cost by day, week, month and year, by kind of work and model, a monthly budget, CSV export, size of notes, attachments and database, backup |
| 6 | About | Version, updates, vault folder, health |

## Rules

- All four themes ship (owner, 2026-12-11): Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen (dark).
- All looks are sets of the same design tokens. No colour is written directly in a component, so a theme can't break one screen.
- Every theme passes the 4.5:1 text contrast check, and Vietnamese accents are checked in every font. All fonts ship with the app and work offline.
- `DESIGN.md` and `AGENTS.md` say "light only" today. Update both in the same change, because the owner asked for themes on 2026-12-11.
- Usage shows tokens and money ([spec 0001](../../docs/specs/0001-cost-context-and-compaction.md)). Every amount is labelled an estimate, in US dollars. A run is priced when it finishes and the amount is stored, so past amounts never move. Unknown is never $0.
- Prices come from pydantic-ai's `RunUsage.cost`. There is no second price calculation: the owner's price is added to the genai-prices data that pydantic-ai reads, matched by the profile's address. A custom address, Ollama or an OpenAI-compatible server never uses a shipped price: Ollama and an address on this computer read "local, no charge", any other is unknown without an own price. Each run stores the profile's provider.
- The monthly budget, in money or tokens, warns at 80%. At 100% a chat send asks "Send this one" or "Allow until the end of the month"; automations wait and web capture saves the raw page marked "waiting for budget", both catching up later; the compaction summary still runs. The allowance is also a switch in Settings > Usage, follows local time and resets itself. It never cuts an answer in half.

## In the chat

- A small ring beside Send shows how full the context is. Tokens, cost, model and the summary of the older part show only on hover, focus or tap; so does each answer's cost.
- Messages can be queued while an answer is being written ([spec 0002](../../docs/specs/0002-message-queue.md)): at most 5, sent one at a time, paused after Stop or a failure, while a question or approval waits, at the budget and on leaving the chat.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| The desktop app gets a new port at every launch, so browser storage does not survive a restart | `desktop/src-tauri/src/sidecar.rs:19-23` | The chosen look is saved in the database (the settings table from v0.4). The server writes it into the page it serves, so the first paint already has it |
| Nine colours are written outside the tokens | `ui/shell.css` (7), `features/board/board.css` (2), the brand label (`DESIGN.md:332`) | Moved into tokens before any theme exists |
| The tool check's score is printed, never saved | `backend/evals/tool_check.py:69-111` | `pnpm tools:index` saves the score, date and question count in a small file next to the index; `pnpm tools:check` fails if the saved score is under 95% or counts other questions |
| A database backup already exists, CLI only | `cli/main.py:142`, `storage/migrate.py` | The Backup button reuses it |
| Every run stores its tokens and trigger, summaries included from v0.4 | `agents/run_store.py:28` | Usage reads `runs`; cost, model and cached tokens are new columns (migration) |

## Tasks

The task table is in [plans/v0.5.0/plan.md](../v0.5.0/plan.md); the GitHub issues it names hold each task's state.

Tasks 1 and 2 run side by side; so do 3 and 4. The Settings pages come one after another because each adds itself to the section list. The order of the cost and queue tasks (11 to 15) follows the table's "Depends on" and flags.

## Done when

- Changing the theme restyles every screen at once and survives a restart.
- Usage totals by day, week, month and year match the `runs` table, and every amount reads as an estimate.
- A run at a custom address with no own price shows "price unknown"; an Ollama run shows "local, no charge".
- The ring and an answer's hover show tokens and cost; a chat's cost equals the sum of its runs.
- The budget warns at 80%; at 100% a chat send asks, unattended work waits and catches up once the month is allowed; CSV export matches the records.
- A message typed during an answer is queued and sent afterwards; after Stop nothing is sent until Resume.
- Screenshots of every screen in every theme are checked.
- Retested in the installed app.

## Risks

| Risk | Mitigation |
|---|---|
| The dark theme breaks a screen nobody opened | Task 9 visits every screen in every theme with axe |
| A font misses Vietnamese marks | Bundled subsets only; the font check in task 3 |
| The budget stops a run that is half done | The check runs only when a run starts |
| Waiting automations and captures are forgotten | `test_budget.py` checks they catch up |
| A local proxy that forwards to a paid service reads "local, no charge" | A known limit of judging by address; the provider's bill is the truth |
| An estimate is read as the bill | Labelled an estimate everywhere; unknown is never $0 |
| The owner's own price becomes a second pricing path | It goes into the price data pydantic-ai reads; `test_profile_prices.py` checks the cost arrives in `RunUsage.cost` and a known model keeps the shipped price |
| A queued message is sent at the wrong moment | Every pause case is a test in the queue task |
| Closing the desktop window skips the close warning | Checked in the queue task, on the built app |

Rollback: revert the task's commit. The default look stays Vở Ô Li, so a reverted theme task leaves the app as v0.4 drew it.
