---
title: "Desktop shell"
status: in-progress
priority: P1
---

# Phase 09 — Desktop shell

## Requirements
- Decide Tauri 2 + a PyInstaller sidecar vs Electron by criteria: size, sidecar staleness, updater, and the Windows process tree. Codex decides; the decision becomes an ADR.
- Build a Windows installer. The shell and the server exit together (a Job Object on Windows).
- The auto-update manifest merges all platforms.

## Validation
- Install and run on a clean Windows user profile; the shell closing kills the server.
- **Owner step:** a fresh-machine install by someone other than the author.

## Result

v0.1.0 is published and installs, but testing the installed app (2026-12-09) found Chat and Capture broken in it (see below). v0.1.1 fixes them. Authenticode signing stays optional.

### v0.1.0 feature test in the installed app (2026-12-09)

| Area | Result |
|---|---|
| Library: note create/edit/history, collection, tags, search, Ctrl K, review rating, duplicate, delete + Undo, Trash restore | Works |
| Board: add, keyboard move, mouse drag, checklist, link a note, comment, List view | Works |
| Your own agent (saved to `vault/.studiolo/agents/`) | Works |
| **Chat** | **Broken**: New chat needs the system Librarian, which the build did not bundle (`no agent named 'librarian'`) |
| **Capture** | **Broken for every link**: trafilatura's `settings.cfg` was not bundled (`No option 'max_file_size'`) |
| System agents and skills (Librarian, Distiller, Digest Clerk, spaced review, weekly digest) | **Missing** for the same reason as Chat |
| Answers from a model, capture distillation | Not tested: no model profile is set up on this PC |

Why it shipped: the 41 e2e tests run against the source backend, and the smoke test checked only plumbing (health, token, CSP, SPA load). Nothing exercised a feature through the frozen sidecar. Fix: `studiolo.spec` bundles `studiolo/system` and trafilatura's data. `studiolo doctor` now checks system agents and skills, the page reader and time zones, and smoke runs it on the built sidecar and opens a chat.

- **Decision.** Tauri 2 around a pinned PyInstaller sidecar, picked by Codex gpt-6.1-sol ([ADR 0010](../../docs/adr/0010-desktop-shell.md)). Setup, layout and release steps: [docs/desktop.md](../../docs/desktop.md).
- **Installer.** `pnpm desktop:build` on `211db62` (all phases 1-8) built `Studiolo_0.1.0_x64-setup.exe` (44.6 MB, per-user NSIS).
- **Smoke.** `desktop/scripts/smoke.ps1`: 24/24 PASS on 2026-12-03. API through the sidecar; token, cookie and CSP; single instance; closing or force-killing the shell ends the backend (Job Object); a backend crash closes the shell; a tampered or wrong-revision sidecar is refused with a clear message and never started; uninstall removes the app.
- **Update manifest.** `desktop/scripts/update-manifest.mjs` merges per-platform entries (tested). A release build refuses placeholder updater keys.
- **Release signing (2026-12-03).** Updater key generated; private key and password in CI secrets (and with the owner), public key and the `pdz1804/studiolo` Releases endpoint in `tauri.release.conf.json`. A local `build.ps1 -Release` produced the `.sig`, and its key id matches the pubkey. `.github/workflows/release.yml` (manual run: build + smoke + `latest.json` as artifacts; `vX.Y.Z` tag: a draft release) passed its first run on a clean `windows-latest` runner: signed build, SMOKE PASSED, `latest.json` finalized. The build-only Desktop workflow passed too.

### Installed from the published release (2026-12-09)

The owner handed the fresh-machine check to the agent and asked it to keep the app installed (no uninstall step).
- **What was run.** `Studiolo_0.1.0_x64-setup.exe` was downloaded from the published v0.1.0 release (47,679,286 bytes) and installed per user into `%LOCALAPPDATA%\Studiolo`. It opened with an empty library and its own server on a free port (`/api/health` 0.1.0). The window was screenshotted and checked. Closing the window ended the shell, the server and WebView2, and freed the port. The app was reopened from the Start menu and left installed.
- **What it was not.** The machine is the author's own PC rather than a clean one, and an agent checked it, not a second person. The clean-runner smoke test in the release workflow still covers uninstall.
- **Found on the way.** Local smoke runs left the installer's remembered folder pointing at their deleted temp folder, so the first real install landed in `%TEMP%`. The smoke test now removes that hint, and it refuses to run beside a real install, whose shortcuts and uninstall entry it would otherwise remove.
- **Data folder.** By default the app files and the data share `%LOCALAPPDATA%\Studiolo`, because Windows paths ignore case. This is safe: the uninstaller deletes only its own files and removes the folder only when it is empty, and "delete app data" targets `dev.studiolo.app`.
- **Small layout nit.** At the default window size (1296 px) the notes-list search box is narrow, so its placeholder shows only "Search no".

### Optional, not blocking

- **Authenticode certificate** (2026-12-04: made optional). Without it, Windows SmartScreen shows "Windows protected your PC" on install, and the user clicks More info → Run anyway once. Updates are unaffected (they use the updater signature). The free route is SignPath Foundation for open-source projects; it plugs into `bundle.windows.signCommand` in the release workflow.