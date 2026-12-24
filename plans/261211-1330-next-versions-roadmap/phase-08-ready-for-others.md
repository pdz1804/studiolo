---
title: "v0.8: ready for other people"
status: in-progress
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

The task table is in [plans/v0.8.0/plan.md](../v0.8.0/plan.md); the GitHub issues it names hold each task's state.

Tasks 1, 3, 5 and 6 run side by side.

## Done when

- [x] On an empty data folder with no key, the guide alone leads to a first accepted note (from source with a temporary `STUDIOLO_HOME`: the guide state is `open`, no profile is usable and the Library is empty; the `first-run-e2e` Playwright test with the scripted model reaches an accepted note and saves the guide as `finished`).
- [ ] The bookmarklet in Edge opens the installed app with the page address in the capture field, and nothing is captured until Capture is pressed; dragging it from the desktop window to a real browser bar is checked in v0.10 task 13.
- [x] Each installer on the release page has its SHA-256, and `docs/desktop.md` explains the warning (the published SHA-256 matches the published installer, #100).
- [x] The name search is recorded (`docs/name-search.md`, public searches dated 2026-12-23, not legal advice).
- [x] Retested in the installed app (v0.8.0; results in #100).

**Progress (2026-12-23):** tasks 1 to 7 are merged; v0.8.0 is published and was retested on the installed app (self-updated from 0.7.0; content tables unchanged apart from the new first-run setting, saved as dismissed for an existing library; results in #100). In the installed-app retest (#100): on an empty data folder the guide shows with three steps, focuses the capture field, can be skipped by keyboard and stays hidden; a `studiolo://capture` link fills the capture field both with the app open and when it starts the app, nothing is saved until Capture, and a `javascript:` address is ignored; the bookmarklet builds the encoded link and carries no session token; the published SHA-256 matches the published installer; an approved outside-agent note reads "From an outside agent"; OpenCode connected on the first try in 2 of 2 runs (17 tools listed; no tool call made in those runs); Claude Code connected, searched, and its note creation waited for approval; all screens load without console errors; `pnpm answers:check` on main scored 26/26. From source with a temporary `STUDIOLO_HOME` on 2026-12-23: the backend reports 0.8.0, `settings.first_run.get` starts at `open`, `profiles.list` has no usable profile, `library.notes.list` has 0 notes, and `settings.first_run.set` saves `dismissed` and reads it back; the `first-run-e2e` Playwright test passed; the bookmarklet, capture-link and capture-flow vitest files passed (16 tests); the release workflow dry run on 2026-12-22 passed without a certificate and uploaded `Studiolo_0.6.1_x64-setup.exe.sha256` next to the installer; `pnpm tools:check` scored 98.4% of 431 questions (424 passed, needs 95%); `docs/name-search.md` is recorded. Not tested: clicking the bookmarklet inside Edge, dragging the bookmarklet from the desktop window to a real browser bar, and completing all three guide steps on the installed build (covered by the end-to-end test from source). The Rust deep-link unit tests were not run here because this machine has no Rust toolchain; they passed in CI on #180.

**Owner only, and what ships instead (none of these is done):**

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
