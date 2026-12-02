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

## Review fixes

Commit `1760e93` on top of the merge of `main` (`46a2fed`; the only conflict was `.gitignore`,
and the CSP change sits on top of the rewritten `static.py` guard).

| Finding | Fix |
|---|---|
| H1 external links | Checked the Tauri 2.13 source first: with no handler, new-window requests are denied silently (links just do nothing). The window is now created in code (`WebviewWindowBuilder`) with `on_new_window` always returning Deny and `on_navigation` guarding top level moves. http(s) links to non-local hosts without credentials open in the system browser via `ShellExecuteW` from Rust (no opener capability); `javascript:`, `file:`, `data:`, loopback hosts and everything else are dropped and logged. Unit tests cover the filter (3 tests). No smoke assertion: a click cannot be driven in WebView2 from the script |
| M2 lost startup error | The message now travels in the splash URL (`?error=`) and `splash.js` reads it on load; a 20 s fallback text replaces "Starting" |
| M1 docs, revision | ADR and `docs/desktop.md` say the hash pin is a consistency check, not tamper-proofing; `backend/packaging/build.ps1` throws without a git revision; `STUDIOLO_SIDECAR_EXE` documented |
| M3 | workflow uses `dtolnay/rust-toolchain@stable` with `toolchain: 1.92.0` |
| M4 | `-Release` throws while the overlay has `OWNER` placeholders; the interrupted-update behaviour (a "Reinstall Studiolo" message, nothing started) is documented |
| M5 | `update-manifest.mjs` writes via temp file + rename; URL must contain the release version; signature must be non-empty base64 (7 node tests) |
| L1 | `verify.rs` uses `file_type()` and refuses symlinks and junctions (reparse points); junction test added |
| L2 | token probe gives up after 3 consecutive 401/403 |
| L3 | comment on `style-src 'unsafe-inline'` in `static.py` |
| L4 | OpenThread failure no longer skips closing the snapshot handle |
| L6 | splash drops the unloaded font (generic sans-serif) |
| L7 | smoke asserts `/api/events` is 200 with the cookie and 401 without |
| L8 | ADR 0010 row added to `AGENTS.md` |

Follow-up commit `192c4c9` after the first re-run of the smoke showed six failures (backend crash and
both stale-sidecar cases). A diagnostic copy of the script passed everything, so the app was fine:
the check killed the backend right after `/api/health` answered, which can be before the shell
finished starting and began watching it (a server that dies during startup is a startup error, the
shell stays up and shows it; that one then blocked the next launch as a second instance). The smoke
now waits for the SPA to load before killing the backend and cleans up a shell that did not exit.
Window creation also retries up to 8 times with every failure logged, as cheap insurance against
WebView2 refusing to start while a previous instance is shutting down (a 0 s relaunch after a
forced kill was probed separately and worked).

Final verification on head `192c4c9` (revision `192c4c9f9a27` in the installer and sidecar manifest):

| Gate | Result |
|---|---|
| `cargo fmt --check`, `cargo clippy --all-targets`, `cargo check --features updater` | clean, zero warnings |
| `cargo test` | 14 passed |
| `node --test` (update manifest) | 7 passed |
| `pnpm desktop:build` | exit 0, installer 38 MB |
| `smoke.ps1`, two runs in a row | `SMOKE PASSED` both (28 assertions each, includes `/api/events` cookie check) |
| `pnpm check` | exit 0 ("All checks passed."): ruff, pyright strict, import-linter, pytest 218 passed, biome, tsc, vitest, vite build, openapi drift |

The Playwright e2e was not run (CSP is desktop-only; the e2e server uses plain `serve`).
