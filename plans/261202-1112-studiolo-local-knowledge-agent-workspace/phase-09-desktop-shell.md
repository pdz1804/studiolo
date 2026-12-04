---
title: "Desktop shell"
status: blocked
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

Everything the build can do is done; what is left needs the owner's credentials or another person.

- **Decision.** Tauri 2 around a pinned PyInstaller sidecar, picked by Codex gpt-6.1-sol ([ADR 0010](../../docs/adr/0010-desktop-shell.md)). Setup, layout and release steps: [docs/desktop.md](../../docs/desktop.md).
- **Installer.** `pnpm desktop:build` on `211db62` (all phases 1-8) built `Studiolo_0.1.0_x64-setup.exe` (44.6 MB, per-user NSIS).
- **Smoke.** `desktop/scripts/smoke.ps1`: 24/24 PASS on 2026-12-03. API through the sidecar; token, cookie and CSP; single instance; closing or force-killing the shell ends the backend (Job Object); a backend crash closes the shell; a tampered or wrong-revision sidecar is refused with a clear message and never started; uninstall removes the app.
- **Update manifest.** `desktop/scripts/update-manifest.mjs` merges per-platform entries (tested). A release build refuses placeholder updater keys.
- **Release signing (2026-12-03).** Updater key generated; private key and password in CI secrets (and with the owner), public key and the `pdz1804/studiolo` Releases endpoint in `tauri.release.conf.json`. A local `build.ps1 -Release` produced the `.sig`, and its key id matches the pubkey. `.github/workflows/release.yml` (manual run: build + smoke + `latest.json` as artifacts; `vX.Y.Z` tag: a draft release) passed its first run on a clean `windows-latest` runner: signed build, SMOKE PASSED, `latest.json` finalized. The build-only Desktop workflow passed too.

### Waiting on the owner (status `blocked` until done)

1. **Fresh-machine install by someone other than the author,** using the steps in docs/desktop.md. The clean CI runner covers install, launch, close and uninstall, but it has dev tools and WebView2, and nobody looked at it.

### Optional, not blocking

- **Authenticode certificate** (2026-12-04: made optional). Without it, Windows SmartScreen shows "Windows protected your PC" on install, and the user clicks More info → Run anyway once. Updates are unaffected (they use the updater signature). The free route is SignPath Foundation for open-source projects; it plugs into `bundle.windows.signCommand` in the release workflow.