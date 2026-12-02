# Desktop app (Windows)

The desktop app is a Tauri 2 window around the same local server `studiolo serve` runs. Why Tauri
and how the process tree and version pinning work: [ADR 0010](adr/0010-desktop-shell.md).

## Layout

| Path | What |
|---|---|
| `desktop/src-tauri/` | Rust shell: sidecar launch, Job Object, manifest check, single instance |
| `desktop/ui/` | Splash page shown until the server is ready (and for startup errors) |
| `desktop/scripts/` | `build.ps1`, `dev.ps1`, `smoke.ps1`, `update-manifest.mjs` (+ tests) |
| `backend/packaging/` | PyInstaller spec, frozen entry point, `build.ps1` |

## Commands

```powershell
pnpm desktop:build    # sidecar -> installer; about 10 min cold
pnpm desktop:dev      # shell against the built sidecar (build it once first)
pwsh desktop/scripts/smoke.ps1   # install, exercise, uninstall; exit 0 = all assertions passed
```

Toolchain: Rust 1.92 (pinned in `desktop/src-tauri/rust-toolchain.toml`, rustup installs it),
MSVC build tools, Node 22+, pnpm, uv. The `desktop` package is installed with `--ignore-workspace`,
so it adds nothing to the root lockfile.

The installer lands in `desktop/src-tauri/target/release/bundle/nsis/`. It installs per user (no
admin) and the data stays in `%LOCALAPPDATA%\studiolo`, exactly as with `serve`. Logs:
`%LOCALAPPDATA%\studiolo\logs\desktop-sidecar.log` (server output) and `desktop-shell.log`
(startup failures, unexpected server exit).

## Version pin and what it is not

Before launch the shell checks `sidecar-manifest.json` (version, revision, protocol, SHA-256 of
every file; links are refused). It is a consistency check that catches a stale, mismatched or
half-updated sidecar. It is not tamper-proofing against someone who can already write to the
install folder: they could rewrite the manifest too. Release signing (below) covers that.
A failed check, including one caused by an interrupted update that left old and new files
mixed, shows a plain "Reinstall Studiolo" message in the window and in
`desktop-shell.log`; nothing is started, and the vault and database are untouched.

`STUDIOLO_SIDECAR_EXE` (path to a `studiolo.exe`) overrides the bundled sidecar. It is used by
`desktop:dev` and the smoke test; the folder holding that exe must still carry a matching
manifest.

Links in the app: an http(s) link to another site opens in the system browser; the window
itself never leaves the app.

## Releasing and updating (owner steps)

Nothing here can run without credentials that are not in the repo.

1. **Updater key.** `pnpm --dir desktop exec tauri signer generate -w <path>`. Keep the private key
   and its password in CI secrets (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
   Put the public key in `desktop/src-tauri/tauri.release.conf.json` (`plugins.updater.pubkey`).
2. **Endpoint.** Replace `OWNER` in the same file with the real GitHub owner, so the updater reads
   `.../releases/latest/download/latest.json`.
3. **Windows code signing.** Buy or provision an Authenticode certificate and configure
   `bundle.windows.certificateThumbprint` (or a signing command). Without it Windows SmartScreen
   warns on every install; it is separate from the updater signature.
4. **Release build.** `pwsh desktop/scripts/build.ps1 -Release` builds with the updater feature and
   signs the update artifact. It refuses to run while `tauri.release.conf.json` still contains the
   `OWNER` placeholders.
5. **Manifest.** Each platform job writes a fragment with `update-manifest.mjs fragment`; one
   final job runs `update-manifest.mjs finalize --platforms ...` and uploads the merged
   `latest.json` with the assets. Finalize fails on a missing, duplicate, unexpected, mismatched
   or unsigned platform. Only Windows is built today, so the platform list is `windows-x86_64`.
6. **Fresh-machine check.** Install on a clean Windows profile as someone other than the author
   (WebView2 missing, no dev tools) and confirm launch, close and uninstall.

## Not covered yet

macOS and Linux shells (no Job Object equivalent; the sidecar exits when its stdin closes),
Authenticode signing, and a signed end-to-end update, all of which need the owner's credentials.
