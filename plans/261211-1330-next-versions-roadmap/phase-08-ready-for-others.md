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
- [ ] The bookmarklet in Edge opens the installed app with the page address in the capture field, and nothing is captured until Capture is pressed.
- [ ] Each installer on the release page has its SHA-256, and `docs/desktop.md` explains the warning.
- [x] The name search is recorded (`docs/name-search.md`, public searches dated 2026-12-23, not legal advice).
- [ ] Retested in the installed app.

**Progress (2026-12-23):** tasks 1 to 6 are merged and v0.8.0 is prepared. Walked from source with a temporary `STUDIOLO_HOME` on 2026-12-23: the backend reports 0.8.0, `settings.first_run.get` starts at `open`, `profiles.list` has no usable profile, `library.notes.list` has 0 notes, and `settings.first_run.set` saves `dismissed` and reads it back; the `first-run-e2e` Playwright test passed; the bookmarklet, capture-link and capture-flow vitest files passed (16 tests); the release workflow dry run on 2026-12-22 passed without a certificate and uploaded `Studiolo_0.6.1_x64-setup.exe.sha256` next to the installer; `pnpm tools:check` scored 98.4% of 431 questions (424 passed, needs 95%); `pnpm answers:check` scored 25 of 26 right (96%); `docs/name-search.md` is recorded. The Edge bookmarklet check, the release-page checksum check and the installed-app retest are still open. The Rust deep-link unit tests were not run here because this machine has no Rust toolchain; they passed in CI on #180.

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
