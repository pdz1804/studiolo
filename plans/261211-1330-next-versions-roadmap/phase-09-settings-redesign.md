---
title: "v0.9: settings that are easy to use"
status: completed
priority: P2
---

# v0.9: settings that are easy to use

The owner approved layout A and a design for every tab on 2026-12-23. Pictures: [design/](../v0.9.0/design/). The pictures use made-up data and are a guide, not a spec: the rules below win.

## Why

- A CSS conflict (`.plain-v` sets `display: grid` over `.settings-layout`'s flex) puts the section menu on top of every settings page.
- Models sets up the same models twice and repeats app details that belong on About.
- Usage mixes costs, budget, search and storage, and only offers the current day, week, month or year.

## Rules

- Keep every control and every fact the pages have today. A page may move it, never drop it. The pull request lists each current control and where it went.
- Keep old addresses working (`/settings`, `/settings/usage`, `/settings/connect` and the rest).
- Budget keeps the money or tokens choice and "Allow until the end of the month".
- Cost keeps "price unknown", "before cost tracking" and "left out" notes. An unknown cost is never drawn as $0. Local runs have no charge.
- Show all work kinds (chat, automation, capture, summary, other) and all note writers (you, app agent, outside agent, import, unknown).
- Charts need direct labels or a table view, and must be readable in all four themes.
- API keys are stored per Windows user, not per data folder: no test touches the real OS keychain (pytest uses the in-memory keyring; only the scripted end-to-end server accepts keys in the browser).

## Done when

- [x] On the production build the menu is beside the content at desktop width and stacks sensibly at 800 px (`frontend/e2e/settings-layout.spec.ts`).
- [x] Usage shows cost over time and tokens by kind of work for preset ranges and a chosen from and to date, with the same range in the CSV download (`backend/tests/test_usage.py`, `frontend/src/features/settings/usage-page.test.tsx`, `frontend/e2e/usage.spec.ts`).
- [x] Every settings tab follows its design and keeps every control it had (the settings vitest suites and e2e checks).
- [x] README and docs name the new pages (`README.md`, `docs/system-architecture.md`, `backend/tests/test_docs_settings.py`).
- [x] Retested in the installed app.

**Progress (2026-12-24):** tasks 1 to 8 are merged and v0.9.0 is released. The source tests cover the layout, usage ranges, and every settings page; `pnpm tools:index` saved 424 of 431 questions (98.4%); `pnpm answers:check` answered 26 of 26 right (100%); `pnpm check:release-notes` and `pnpm check:openapi-drift` pass. Retested in the installed v0.9.0 on 2026-12-24: every settings page at 1366 and 800 px and in the dark theme, old addresses, date presets, custom range, table view, CSV download, no page errors. The retest found the table alignment bug (#228) and the About vector search line (#229), both filed.
