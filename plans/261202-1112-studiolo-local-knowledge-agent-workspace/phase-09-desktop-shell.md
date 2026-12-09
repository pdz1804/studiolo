---
title: "Desktop shell"
status: completed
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

v0.1.0 is published and installs, but testing the installed app (2026-12-09) found Chat and Capture broken in it (see below). v0.1.1 fixes them. The first real update (v0.1.0 → v0.1.1) left old files behind and the app refused to start until reinstalled; v0.1.2 fixes the installer. Authenticode signing stays optional.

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

### v0.1.2: an update repairs a broken install by itself (2026-12-09)

Release smoke 38/38 PASS on the clean runner, including the three new update checks. Before publishing, a leftover file was planted in the installed app's `sidecar\_internal\frontend_dist\assets` to recreate the v0.1.1 failure. Then the app was opened from the Start menu.

| Check | Result |
|---|---|
| Launch with the leftover file | Refused with "Reinstall Studiolo", as v0.1.1 was |
| Updater runs anyway, installs v0.1.2 | Works, silent, 95 s |
| After the update | Leftover gone; server starts; health 0.1.2; doctor all ok (vault 3 notes, index 3, migrations 0008) |
| Library, Ctrl K (one Esc), Board + List, Agents & skills (5 system + 1 own), New chat, Capture (waits for a model), Automations, Settings (API ok v0.1.2) | Works |
| Clean-up | All test items moved to Trash (3 notes, 1 collection, 2 tasks, 2 chats, 1 agent, 1 automation); 3 failed captures dismissed. Nothing deleted for good |

Phase 9 is complete: the published app installs, updates itself (including out of a broken state), and its features work through the frozen server. Model answers and capture drafts stay untested on this PC (no model key). Authenticode signing stays optional.

### First real update, v0.1.0 → v0.1.1 (2026-12-09)

v0.1.1 was published (smoke 35/35 PASS on the clean runner, with the new doctor, Librarian and chat checks). The installed app was closed and reopened; its updater fetched and installed v0.1.1 in about 90 s with no prompt.

| Check | Result |
|---|---|
| Updater found, downloaded and installed v0.1.1; shell relaunched | Works |
| Server start after the update | **Refused**: `_internal/frontend_dist/assets/index-BgEZMuyy.js` (a v0.1.0 asset) was still there, and the manifest check rejects unexpected files |
| Data (vault, database, backups) | Untouched |
| Repair | Removed `sidecar\` and ran the v0.1.1 installer silently: health 0.1.1, doctor all ok, migration 0007→0008 with its backup |

Cause: NSIS copies new files over the old install and never deletes, so a file only the old version had survives. Fix for v0.1.2: an installer hook (`desktop/src-tauri/windows/installer-hooks.nsh`) empties `sidecar\` before copying, and smoke step 7 installs over an install holding a leftover file and requires the app to start. The update check runs even when the server is refused, so v0.1.0 → v0.1.1 installs that hit this repair themselves on the v0.1.2 update. The v0.1.1 release notes now list it as a known problem.

v0.1.1 retest in the repaired install: Agents & skills lists the 5 system agents and 2 skills; New chat opens and sending says a model must be set up (expected, no model on this PC); Capture reads the page and waits for a drafting model; the automation "Every Sunday at 20:00" with @digest-clerk saves with next run 13 Dec 2026 20:00, and Run now retries for want of a model; Ctrl K closes with one Esc; Duplicate names the new note; the notes search box is 293 px wide at 1280 px; board cards kept their columns.

### Installed from the published release (2026-12-09)

The owner handed the fresh-machine check to the agent and asked it to keep the app installed (no uninstall step).
- **What was run.** `Studiolo_0.1.0_x64-setup.exe` was downloaded from the published v0.1.0 release (47,679,286 bytes) and installed per user into `%LOCALAPPDATA%\Studiolo`. It opened with an empty library and its own server on a free port (`/api/health` 0.1.0). The window was screenshotted and checked. Closing the window ended the shell, the server and WebView2, and freed the port. The app was reopened from the Start menu and left installed.
- **What it was not.** The machine is the author's own PC rather than a clean one, and an agent checked it, not a second person. The clean-runner smoke test in the release workflow still covers uninstall.
- **Found on the way.** Local smoke runs left the installer's remembered folder pointing at their deleted temp folder, so the first real install landed in `%TEMP%`. The smoke test now removes that hint, and it refuses to run beside a real install, whose shortcuts and uninstall entry it would otherwise remove.
- **Data folder.** By default the app files and the data share `%LOCALAPPDATA%\Studiolo`, because Windows paths ignore case. This is safe: the uninstaller deletes only its own files and removes the folder only when it is empty, and "delete app data" targets `dev.studiolo.app`.
- **Small layout nit.** At the default window size (1296 px) the notes-list search box is narrow, so its placeholder shows only "Search no".

### Optional, not blocking

- **Authenticode certificate** (2026-12-04: made optional). Without it, Windows SmartScreen shows "Windows protected your PC" on install, and the user clicks More info → Run anyway once. Updates are unaffected (they use the updater signature). The free route is SignPath Foundation for open-source projects; it plugs into `bundle.windows.signCommand` in the release workflow.