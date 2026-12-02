# Phase 09 lane 9A: desktop shell report

Status: DONE_WITH_CONCERNS (owner steps and a fresh-machine install remain; see the end).

## Decision

Tauri 2 + pinned PyInstaller one-folder sidecar. Decider: Codex (gpt-6.1-sol), confirming an earlier
gpt-5.6-terra run (that one ran before the controller's note arrived; same verdict). Recorded in
`docs/adr/0010-desktop-shell.md`. Criteria and toolchain facts: `desktop/decision-input.md`.
Toolchain found: rustc/cargo 1.91.1 (Tauri 2.13 needs 1.92, so `rust-toolchain.toml` pins 1.92.0),
node 24.2.0, pnpm 11.5.2, uv 0.11.21, VS2022 BuildTools, codex 0.160.0.

## What was built

| Area | Result |
|---|---|
| Sidecar | `backend/packaging/{entry.py,studiolo.spec,build.ps1}`: PyInstaller 6.16.0 one-folder, SPA + migrations + package metadata bundled, `sidecar-manifest.json` (version, revision, protocol, SHA-256 of every file) |
| Backend (additive) | `serve --desktop`: exits gracefully when stdin closes, sends a CSP header on the index page. Plain `serve` unchanged. `create_app(content_security_policy=...)`, `mount_spa(csp=...)` |
| Shell | `desktop/src-tauri`: free loopback port, hash-verified launch, authenticated readiness handshake, window navigated to the served origin (cookie auth unchanged), navigation locked to that origin, empty Tauri capability set, single instance registered first |
| Process tree | Job Object KILL_ON_JOB_CLOSE, sole non-inheritable handle in the shell; sidecar created suspended, assigned, then resumed; terminated if assignment fails; no breakaway; shell outside the job so an updater survives; bounded 5 s graceful stop; shell exits if the sidecar dies |
| Version pin | one version (build.ps1 refuses a backend/app mismatch), source revision, protocol const; shell refuses mismatched identity, changed, missing or extra files, wrong `/api/health` version, or a server that rejects the session token |
| Updater | `updater` cargo feature + `tauri.release.conf.json` overlay (compile-checked, not run); `desktop/scripts/update-manifest.mjs` fragment + finalize (rejects missing, duplicate, unexpected, mismatched, unsigned) with 6 node tests |
| Installer | NSIS, per-user, `pnpm desktop:build`; data stays in `%LOCALAPPDATA%\studiolo` |
| CI | `.github/workflows/desktop.yml`: windows-latest, build + tests + smoke, not a required check (not run here) |
| Splash | `desktop/ui/index.html`, Vở Ô Li tokens, red-pen error text, `impeccable detect` clean |

## Sizes and timings (this machine, RTX laptop, release build)

| Item | Value |
|---|---|
| Sidecar folder | 68.3 MB |
| Installer (NSIS) | 38 MB |
| Installed size | 71.6 MB |
| Install (silent) | 5.7 to 8.5 s |
| Launch to healthy, authenticated | 3.6 s (warm) to 10.5 s (first run) |
| Cold `pnpm desktop:build` | about 5 min sidecar + about 10 min Rust release (LTO) |

## Smoke output (`pwsh desktop/scripts/smoke.ps1`, exit 0)

```
PASS  silent install into a spaced, non-ASCII path (5.7s)
PASS  installed shell exe present: studiolo-desktop.exe
PASS  bundled sidecar present
INFO  installed size 71.6 MB; installer 38 MB
PASS  sidecar started as a child of the shell
PASS  /api/health answers through the sidecar on port 63328 (3.6s after launch)
PASS  health reports version 0.1.0
PASS  session token authenticates an API call
PASS  the API refuses a call without the token (401)
PASS  index page carries the restrictive CSP header
PASS  WebView2 loaded the SPA bundle from the sidecar origin (asset request logged)
PASS  WebView2 host processes belong to the app
PASS  second launch exits instead of opening another window
PASS  still exactly one backend after the double launch
PASS  the first shell is untouched
PASS  closing the window exits the shell
PASS  sidecar PID 35276 is gone after the shell closed
PASS  sidecar shut down gracefully (session token removed)
PASS  after a forced kill of the shell, sidecar PID 9936 dies too (Job Object)
PASS  when the backend crashes the shell exits
PASS  the crash was logged
PASS  stale sidecar (tampered file) refused with a clear message
PASS  stale sidecar (tampered file): no backend process was started
PASS  stale sidecar (tampered file): the shell stays up showing the error
PASS  stale sidecar (wrong revision) refused with a clear message
PASS  stale sidecar (wrong revision): no backend process was started
PASS  stale sidecar (wrong revision): the shell stays up showing the error
PASS  uninstall removes the app
SMOKE PASSED
```

A manual run also showed, in the sidecar log, the SPA's `GET /api/events` (cookie-authenticated)
and all font assets returning 200 under the CSP, so the policy does not break the app.

## Gates

- `cargo test` 10 passed (sidecar, manifest verify, navigation guard); `cargo clippy --all-targets` clean; `cargo check --features updater` clean.
- `node --test` update-manifest: 6 passed.
- Backend: ruff, pyright strict 0 errors, pytest 218 passed, coverage 94 %.
- `pnpm lint` clean. `pnpm check`: see the final message (run last, after the last edit).
- Playwright e2e not run: the CSP is sent only by `serve --desktop`, and the e2e server uses the plain path.

## Issues and notes

- The first smoke run found a test-only race: relaunching right after a forced kill hits the dying
  process's single-instance mutex; the smoke now waits for the process to exit.
- Sidecars are identified by `--desktop` in the smoke because the 8.3 temp path never matches
  `ExecutablePath`.
- Hard kill of the shell terminates the sidecar without its shutdown hooks; SQLite stays consistent
  and the next launch deletes a stale token.
- Files outside my list touched only additively: `.gitignore`, root `package.json` (two scripts),
  `backend/src/studiolo/{cli/main.py,api/app.py,api/static.py}`, two backend test files.
  `AGENTS.md` ADR table not updated (not mine): add a row for 0010.

## Owner steps (nothing can be done without these)

1. Updater keypair (`tauri signer generate`), private key and password into CI secrets, public key
   into `desktop/src-tauri/tauri.release.conf.json`.
2. Real update endpoint (replace `OWNER` in the same file).
3. Authenticode certificate and `bundle.windows` signing config (SmartScreen warns without it).
4. A fresh-machine install by someone other than the author, on a clean Windows profile without
   WebView2 or dev tools, including N-1 to N upgrade and an interrupted update.
5. macOS and Linux shells are not built; there is no job object equivalent there yet.

Unresolved questions: none blocking. Whether the CSP should also apply to plain `serve` is a
product call; kept off to leave `serve` unchanged.
