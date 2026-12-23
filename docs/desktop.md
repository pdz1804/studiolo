# Desktop app (Windows)

The desktop app is a Tauri 2 window around the same local server `studiolo serve` runs. Why Tauri
and how the process tree and version pinning work: [ADR 0010](adr/0010-desktop-shell.md).

## Layout

| Path | What |
|---|---|
| `desktop/src-tauri/` | Rust shell: sidecar launch, Job Object, manifest check, single instance, deep links, updater |
| `desktop/ui/` | Splash page shown until the server is ready (and for startup errors) |
| `desktop/scripts/` | `build.ps1`, `dev.ps1`, `smoke.ps1`, `smoke-helpers.ps1` (+ tests), `update-manifest.mjs` (+ tests) |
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
admin) into `%LOCALAPPDATA%\Studiolo`, which is also the data folder (Windows paths ignore case),
exactly as with `serve`. Logs: `%LOCALAPPDATA%\studiolo\logs\desktop-sidecar.log` (server output)
and `desktop-shell.log` (startup failures, unexpected server exit).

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
itself never leaves the app. Installing the app registers the `studiolo://` link; it opens the
Capture page with the page address filled in, accepting only `http` and `https` addresses up to
2,000 characters and dropping anything else.

## Releasing and updating

The updater key and its public half are set up. Authenticode signing is optional and switched off
until the owner adds a certificate; until then each release publishes a SHA-256 with the installer
(see [Installer trust without a certificate](#installer-trust-without-a-certificate)).

1. **Updater key.** Generated with `tauri signer generate`. The private key and its password are in
   the CI secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and in the
   owner's password manager; never in the repo. The public key is in
   `desktop/src-tauri/tauri.release.conf.json` (`plugins.updater.pubkey`). Losing the private key
   means installed copies can never update again: a new key needs a manual reinstall.
2. **Endpoint.** The updater reads
   `https://github.com/pdz1804/studiolo/releases/latest/download/latest.json`, which is the
   `latest.json` of the newest published (not draft) release.
3. **Release build.** `.github/workflows/release.yml`.
   - A manual run builds `build.ps1 -Release` (updater feature, signed update artifact), runs the
     smoke test on the clean runner and keeps installer, `.sha256`, `.sig` and `latest.json` as
     workflow artifacts. Nothing is published.
   - Pushing a tag `vX.Y.Z` (it must match the app version) does the same and creates a **draft**
     release. Publishing the draft is what offers the update to installed apps.
   - Both refuse to build without release notes for the version, `docs/releases/vX.Y.Z.md`
     ([shape](releases/README.md)). The file becomes the release text and the `notes` in
     `latest.json`.
   - Version bump checklist: `backend/pyproject.toml`, `backend/src/studiolo/__init__.py`, the
     three `package.json` files, `desktop/src-tauri/Cargo.toml` and `tauri.conf.json`; then
     `uv lock`, the `studiolo-desktop` entry in `Cargo.lock`, `pnpm export-openapi`, and the notes.
   - Locally: `pwsh desktop/scripts/build.ps1 -Release` with the two variables above set. It
     refuses to run while the overlay still has `OWNER` placeholders.
4. **Manifest.** The platform job writes a fragment with `update-manifest.mjs fragment`; the final
   job runs `update-manifest.mjs finalize --platforms ...` into the one `latest.json`. Finalize fails
   on a missing, duplicate, unexpected, mismatched or unsigned platform. Only Windows is built
   today, so the platform list is `windows-x86_64`.
5. **Windows code signing (optional, dormant).** The workflow signs the installer with Authenticode
   only when the secrets `WINDOWS_CERTIFICATE` (base64 of the `.pfx`) and
   `WINDOWS_CERTIFICATE_PASSWORD` exist. It then imports the certificate into the runner's store and
   writes `tauri.windows.conf.json` with its thumbprint, so Tauri signs during the build, before it
   writes the updater `.sig`; the updater signature still covers the same installer. The sidecar
   build signs its `.exe` and `.dll` files with the same certificate before it writes
   `sidecar-manifest.json`, so Tauri leaves those files untouched and the manifest still matches the
   bundled server. With no certificate the import step is skipped and the build runs unsigned. The
   certificate itself comes from the owner (identity check; free for open-source projects through
   SignPath Foundation, or a paid certificate); never commit it. It is separate from the updater
   signature: updates work either way.
6. **Install check.** The release workflow's smoke test runs on a fresh GitHub Windows runner (but
   one with dev tools and WebView2). v0.1.0 was also installed from the published release on the
   owner's PC: launch and close confirmed, left installed. The smoke test refuses to run for a
   user who has Studiolo installed, because its own uninstall would remove that install's
   shortcuts and uninstall entry. Run it on CI or as another Windows user.

## Installer trust without a certificate

Without Authenticode signing, SmartScreen shows "Windows protected your PC" when the installer is
downloaded from a browser. The owner of the PC clicks **More info → Run anyway** to continue. The
installer still updates and is signed by the updater key (above), but Windows does not show that
signature in this dialog.

Every release publishes `Studiolo_<version>_x64-setup.exe.sha256` next to the installer, in the
release assets and in the workflow artifact. Its single line is the lowercase SHA-256 hex digest,
two spaces and the file name, the shape `sha256sum` writes. To check the downloaded installer:

```powershell
(Get-FileHash .\Studiolo_<version>_x64-setup.exe -Algorithm SHA256).Hash.ToLowerInvariant()
```

The lowercase hash must match the first field of the `.sha256` file. `Get-FileHash` prints uppercase
hex; the `.sha256` file is lowercase, so lowercase it or compare without regard to case.
`certutil -hashfile Studiolo_<version>_x64-setup.exe SHA256` does the same. A mismatch means the
download is incomplete or was tampered with: delete it and download again from the release page.

The default install folder `%LOCALAPPDATA%\Studiolo` is also the data folder (Windows paths ignore
case). The uninstaller removes only its own files and deletes the folder only when it is empty, so
the vault and database stay.

## Not covered yet

macOS and Linux shells (no Job Object equivalent; the sidecar exits when its stdin closes),
an Authenticode certificate (the signing step is ready but dormant), and showing release notes in
the app (it updates silently at launch).

## Updates

At launch the shell checks the endpoint, and when a newer signed release is published it downloads
and installs it without asking. The installer copies files over the old install, so the hook
`desktop/src-tauri/windows/installer-hooks.nsh` first empties the `sidecar` folder. It runs before
Tauri's "app is running" check, so it waits up to 15 s for the old server to exit and leaves the
folder alone if it is still running (installing over an open app). Without the hook,
files only the old version had stay behind and the manifest check refuses the folder. That is what
happened to v0.1.0 → v0.1.1 on 2026-12-09, the first real update; v0.1.2 adds the hook. Smoke step
7 installs over an install with a leftover file and requires the app to start. The update check
runs even when the server is refused, so an install broken this way repairs itself with the next
release.
