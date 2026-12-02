# 0010 — Desktop shell: Tauri 2 around a pinned PyInstaller sidecar

- Status: Accepted
- Date: 2026-12-02
- Deciders: Codex (gpt-6.1-sol), confirming an earlier gpt-5.6-terra run; owner: Phu Nguyen

## Context
ADR 0001 deferred the desktop shell to phase 9 and named the criteria: installer size, sidecar
update behaviour, the auto-updater, and Windows process-tree cleanup. The shell wraps the same
two parts as `studiolo serve`: the Python backend (loopback only, per-launch token, HttpOnly
cookie handed out with the index page) and the built React UI. Windows first; no signing
certificates exist yet. Toolchains on the dev machine and on GitHub `windows-latest`: Rust and
MSVC, Node 24, pnpm, uv.

## Decision
**Tauri 2 with a PyInstaller one-folder build of the backend as a sidecar.**

- The shell picks a free loopback port, starts `studiolo serve --desktop --port N`, waits for
  `/api/health` and an authenticated probe, then navigates its one window to `http://127.0.0.1:N/`.
  The existing cookie auth, Host and Origin checks run unchanged; the page gets no IPC (the Tauri
  capability set is empty) and navigation is locked to the sidecar origin.
- **Process tree.** The shell creates a Windows Job Object with `KILL_ON_JOB_CLOSE` and holds its
  only (non-inheritable) handle. The sidecar is created suspended, assigned to the job, then
  resumed; if assignment fails it is terminated, never run unguarded. No breakaway. The shell is
  not in the job, so an updater/installer it launches outlives it. On a normal exit the shell
  closes the sidecar's stdin, which makes `serve --desktop` shut down gracefully; after a
  5 s grace period the shell kills it. If the sidecar dies the shell exits.
- **Version pinning.** One release version (backend `__version__` = app version, enforced by
  `backend/packaging/build.ps1`), one source revision and one protocol constant
  (`src-tauri/src/release.rs`). `sidecar-manifest.json` carries all three plus the SHA-256 of every
  file in the folder; before launching, the shell checks the identity and re-hashes the tree and
  rejects changed, missing, extra or linked (symlink, junction) files. `/api/health` must report
  the same version and the backend must accept the session token that only it could have
  written (three refusals in a row end the wait). This is a consistency check against stale,
  mismatched or half-updated sidecars. It is not tamper-proofing: the manifest sits next to
  the files, so an attacker who can already write to the user's install folder can rewrite
  both. Authenticode and the updater signature are what protect against a swapped release.
- **Single instance.** `tauri-plugin-single-instance` is registered first; a second launch exits
  and focuses the first window, before any backend starts.
- **Links.** The window shows only the splash page and the sidecar origin. `target=_blank` and
  `window.open` never create a window; an http(s) link to a non-local host is opened in the
  system browser from Rust (so the webview needs no opener capability), and everything else
  (`javascript:`, `file:`, `data:`, loopback hosts, embedded credentials) is dropped.
- **CSP.** `serve --desktop` sends a restrictive `Content-Security-Policy` with the index page
  (self-hosted scripts, same-origin API and SSE, no objects or frames). Plain `serve` is unchanged.
- **Updater.** `tauri-plugin-updater` behind the `updater` cargo feature plus a release config
  overlay. Platform jobs emit immutable fragments; one finalizer (`desktop/scripts/update-manifest.mjs`)
  validates the whole platform matrix and writes the merged `latest.json`, rejecting missing,
  duplicate, unexpected, mismatched or unsigned entries. The shell, SPA and the whole sidecar
  folder ship as one release.
- Data stays in `%LOCALAPPDATA%\studiolo`, as with `serve`.
- `STUDIOLO_SIDECAR_EXE` points the shell at another sidecar exe. It exists for development
  and the smoke test; the folder next to it still has to pass the manifest check.

## Options considered
| Criterion | Tauri 2 + sidecar | Electron + sidecar |
|---|---|---|
| Installer size | Shell adds a few MB (system WebView2) | Adds about 80-100 MB (bundled Chromium) |
| Sidecar staleness | Small Rust launcher verifies a manifest before launch | Same is possible in JS |
| Auto-update | Signed `latest.json`, multi-platform, minisign key | `latest.yml` per platform, merge is ours to build |
| Windows process tree | Job Object via the `windows` crate, direct | Needs a native addon or helper; Node has no API |
| Dev loop | Rust + Node, slower first compile | Node only, faster |
| Toolchains here and in CI | Rust, MSVC, WebView2 already present | Node present |
| Attack surface | No Node or second browser; empty IPC | Larger runtime next to a large Python bundle |

The Python bundle (about 70 MB) is the same either way, so Electron would add a second browser
engine on top of it for no gain. Tauri wins on size, on proving the process-tree behaviour
natively, and on a built-in signed updater.

## Consequences
- Good: small shell, kill-on-close that survives a shell crash, a sidecar that cannot be stale or
  swapped, one-folder updates verified by hash and by signature.
- Bad: a Rust toolchain (pinned to 1.92 in `rust-toolchain.toml`, the minimum for current Tauri)
  joins the build; the first compile takes minutes; PyInstaller needs per-target builds and
  hidden-import upkeep.
- Needs WebView2 at runtime. The NSIS installer downloads the bootstrapper when it is missing.
- Owner-provided, not in the repo: updater minisign keypair, Authenticode certificate, the real
  update endpoint, and a fresh-machine install by someone other than the author (see
  `docs/desktop.md`).
- A hard kill of the shell (or its job closing) terminates the sidecar without its shutdown
  hooks. SQLite stays consistent; a stale session token file is removed by the next launch.
- macOS and Linux have no job object: the stdin pipe closing is the only parent-death signal
  there. Their builds and a native process-group guard are future work.
