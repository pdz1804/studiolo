---
title: "v0.9: settings that are easy to use"
release: v0.9.0
status: in-progress
---

# v0.9: settings that are easy to use

Scope, rules and "Done when" for the release: [phase-09-settings-redesign.md](../261211-1330-next-versions-roadmap/phase-09-settings-redesign.md). Designs: [design/](design/). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-9-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | Settings layout with a grouped menu | `features/settings/settings-layout.tsx`, new `settings.css`, `ui/shell.css`, `app/router.tsx`, new Browser and Storage pages | - | Playwright geometry check on the production build at 1366 px and 800 px; search and storage moved off Usage, bookmarklet moved to Browser; old addresses work | - | #196 |
| 2 | Usage data for any date range | `contracts/usage.py`, `modules/settings/usage.py`, `agents/run_store.py`, `openapi.json`; `frontend/src/api/generated/`, `frontend/src/api/actions.ts` | - | tests for local-day boundaries, empty days, unknown prices, a reversed range and a single day; `period` still works; run history is not pruned; `pnpm check:openapi-drift` passes | O | #197 |
| 3 | Usage page with charts and date range | `features/settings/usage-page.tsx`, `usage.css`, new chart components | 1, 2 | vitest and Playwright: presets and from and to dates change the charts, the table view and the CSV range | - | #198 |
| 4 | Models page | `settings-page.tsx`, `models-settings.tsx`, `profiles-panel.tsx`, `profile-form.tsx`, `models.css` | 1 | one "Who does what" table; app details only on About; `first-run.spec.ts` still passes without being weakened | - | #199 |
| 5 | Memory and Tools pages | `memory-page.tsx`, `agents-page.tsx` and their css | 1 | vitest: search and filters work on real data; forget everything still asks first | - | #200 |
| 6 | Coding agents and Browser pages | `connect-page.tsx`, `connect.css`, the Browser page | 1 | vitest: every client's block and copy button; three numbered steps; the bookmarklet is unchanged | - | #201 |
| 7 | Appearance, Storage and About pages | `appearance-page.tsx`, `about-page.tsx`, the Storage page and their css | 1 | vitest; the appearance preview stays beside the choices; version, vault and search state shown once | - | #202 |
| 8 | Update README and docs for the new pages | `README.md`, `docs/` | 3, 4, 5, 6, 7 | every page name and path in the docs exists in the app | - | #203 |
| 9 | Release v0.9.0 | version files, `docs/releases/v0.9.0.md`, phase-09 | 1, 2, 3, 4, 5, 6, 7, 8 | "Done when" in phase-09, checked in the installed app | - | #204 |
