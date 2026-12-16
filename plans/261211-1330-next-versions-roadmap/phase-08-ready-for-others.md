---
title: "v0.8: ready for other people"
status: pending
priority: P3
---

| # | Change | Why |
|---|---|---|
| 1 | Signed installer | Windows currently warns "Windows protected your PC" |
| 2 | First-run guide: key, first link, first draft | The owner used the app for two days before a model was set up |
| 3 | Browser button to save the current page | Saves copying links |
| 4 | Trademark check on the name | Still open in the PRD |

No drawn design. The guide uses only `DESIGN.md` tokens and components.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| The backend listens on a new free port at every launch, and `/api` refuses other origins and requests without the launch token | `desktop/src-tauri/src/sidecar.rs:19-23`, `api/security.py:1-25` | A browser extension can't post to the app. The button opens `studiolo://capture?url=…` instead: the desktop shell shows the app with the capture field filled, and the owner presses Capture. A website can't create drafts by itself |
| The shell already keeps one instance and has no deep-link plugin | `desktop/src-tauri/Cargo.toml:14-15` | Add the Tauri deep-link plugin; a second launch with the link hands it to the open window |
| Updates are already signed with the updater key; the installer itself has no Authenticode signature | `.github/workflows/release.yml:3-5,58-62` | Only a paid certificate removes the warning (owner only) |

## Tasks

| # | Task | Files and areas | Proved by | Flags | After |
|---|---|---|---|---|---|
| 1 | Guide state: whether the guide was finished or dismissed, saved in the database | settings action, `contracts/system.py` | `test_first_run.py` | O | |
| 2 | First-run guide: shown when no model works yet or the library is empty and it was not dismissed; steps key (the profile form), first link (the capture field), first draft (the review inbox); each step ticks itself when done | new `features/first-run/`, `app/shell.tsx` | vitest; Playwright `first-run.spec.ts` on an empty data folder with no key, using the e2e server's scripted model, reaches an accepted first note | | 1 |
| 3 | `studiolo://capture?url=` deep link: only `http`/`https` addresses up to 2,000 characters; the window opens `/capture?url=…` on its own origin; the page fills the capture field and never submits by itself | `desktop/src-tauri/` (`Cargo.toml`, `src/main.rs`, new `src/deep_link.rs`, `tauri.conf.json`), `features/capture/`, `app/router.tsx` | Rust unit tests: `javascript:`, `file:`, long and malformed addresses are dropped; vitest: the field is filled and nothing is sent until Capture | | |
| 4 | "Save from your browser": a bookmarklet the owner drags to the bookmarks bar, shown in Settings > Connect an agent | `features/settings/connect-page.tsx` | vitest: the bookmarklet only builds the `studiolo://` link from `location.href`; manual check in Edge and Chrome on the installed app | | 3 |
| 5 | Installer trust without a certificate: publish a SHA-256 file with each installer; `docs/desktop.md` explains the warning and how to check the hash; `release.yml` signs the installer only when a certificate secret exists, and skips that step otherwise | `.github/workflows/release.yml`, `docs/desktop.md` | a release-workflow dry run (`workflow_dispatch`) uploads the hash; the build passes with no certificate secret | | |
| 6 | Name search record: free public trademark searches for "Studiolo" (WIPO Global Brand Database, USPTO), date and results, marked "not legal advice". `PRODUCT.md` keeps the name "Undecided" | new `docs/name-search.md` | review | | |
| 7 | Release v0.8.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.8.0.md`, this file | "Done when" in the installed app | | 1-6 |

Tasks 1, 3, 5 and 6 run side by side.

## Done when

- On an empty data folder with no key, the guide alone leads to a first accepted note.
- The bookmarklet in Edge opens the installed app with the page address in the capture field, and nothing is captured until Capture is pressed.
- Each installer on the release page has its SHA-256, and `docs/desktop.md` explains the warning.
- The name search is recorded.
- Retested in the installed app.

**Owner only, and what ships instead:**

| Check | Why only the owner | Shipped instead |
|---|---|---|
| 3 people install it without help and still use it after 2 weeks | Needs real people and two weeks | Task 2's test: a fresh install with no key reaches a first note through the guide alone |
| A paid code-signing certificate | Costs money and needs the owner's identity; never bought or signed up for by an agent | Task 5: SHA-256 per installer, the explanation, and a signing step that switches on when the owner adds a certificate |
| Publishing a browser extension in a store | Needs a developer account | Task 4: a bookmarklet that works in any browser without a store |
| Legal trademark clearance | Needs a lawyer | Task 6: a dated public search, not legal advice |

## Risks

| Risk | Mitigation |
|---|---|
| A web page opens `studiolo://` links to flood the capture field | The link only fills the field; nothing is captured until the owner presses Capture |
| The deep link registers only when installed, not in development | Checked in the installed app at release |

Rollback: revert the task's commit. Task 3 adds a Tauri plugin; reverting it removes the `studiolo://` registration on the next update.
