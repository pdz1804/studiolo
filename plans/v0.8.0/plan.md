---
title: "v0.8: ready for other people"
release: v0.8.0
status: in-progress
---

# v0.8: ready for other people

Scope, design and "Done when" for the release: [phase-08-ready-for-others.md](../261211-1330-next-versions-roadmap/phase-08-ready-for-others.md). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-8-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | First-run guide state | settings action, `contracts/system.py` | - | `test_first_run.py` | O | #94 |
| 2 | First-run guide: key, first link, first draft | new `features/first-run/`, `app/shell.tsx` | 1 | vitest; Playwright `first-run.spec.ts` on an empty data folder with no key, using the e2e server's scripted model, reaches an accepted first note | - | #95 |
| 3 | studiolo://capture link | `desktop/src-tauri/` (`Cargo.toml`, `src/main.rs`, new `src/deep_link.rs`, `tauri.conf.json`), `features/capture/`, `app/router.tsx` | - | Rust unit tests: `javascript:`, `file:`, long and malformed addresses are dropped; vitest: the field is filled and nothing is sent until Capture | - | #96 |
| 4 | Capture bookmarklet | `features/settings/connect-page.tsx` | 3 | vitest: the bookmarklet only builds the `studiolo://` link from `location.href`; manual check in Edge and Chrome on the installed app | - | #97 |
| 5 | Installer checksums and dormant signing step | `.github/workflows/release.yml`, `docs/desktop.md` | - | a release-workflow dry run (`workflow_dispatch`) uploads the hash; the build passes with no certificate secret | - | #98 |
| 6 | Public trademark search | new `docs/name-search.md` | - | review | - | #99 |
| 7 | Release v0.8.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.8.0.md`, `plans/261211-1330-next-versions-roadmap/phase-08-ready-for-others.md` | 1, 2, 3, 4, 5, 6 | "Done when" in phase-08-ready-for-others.md, checked in the installed app | - | #100 |

## Task details

1. Guide state: whether the guide was finished or dismissed, saved in the database
2. First-run guide: shown when no model works yet or the library is empty and it was not dismissed; steps key (the profile form), first link (the capture field), first draft (the review inbox); each step ticks itself when done
3. `studiolo://capture?url=` deep link: only `http`/`https` addresses up to 2,000 characters; the window opens `/capture?url=…` on its own origin; the page fills the capture field and never submits by itself
4. "Save from your browser": a bookmarklet the owner drags to the bookmarks bar, shown in Settings > Connect an agent
5. Installer trust without a certificate: publish a SHA-256 file with each installer; `docs/desktop.md` explains the warning and how to check the hash; `release.yml` signs the installer only when a certificate secret exists, and skips that step otherwise
6. Name search record: free public trademark searches for "Studiolo" (WIPO Global Brand Database, USPTO), date and results, marked "not legal advice". `PRODUCT.md` keeps the name "Undecided"
7. Release v0.8.0
