# Decision request: Studiolo desktop shell

Studiolo = local-first study app. Python FastAPI backend (`studiolo serve`, binds 127.0.0.1 only, serves built React SPA, sets an HttpOnly SameSite=Strict cookie carrying a per-launch token on index.html, Host allow-list + Origin check). Data dir %LOCALAPPDATA%\studiolo. Windows-first, macOS/Linux later. Solo owner, no signing certs yet.

Shell must: launch a PyInstaller one-folder backend sidecar on a free loopback port, wait for /api/health, open a window at the served origin (cookie auth unchanged, no IPC bridge needed), be single-instance, kill the sidecar tree when the shell exits or crashes (Windows Job Object KILL_ON_JOB_CLOSE), refuse a sidecar whose version differs from the app version, ship an auto-update manifest merging all platforms, produce a Windows installer.

Machine: rustc/cargo 1.91 + VS2022 BuildTools (MSVC) installed, node 24, pnpm 11, uv. CI: GitHub windows-latest (has Rust, Node, MSVC).

## Criteria
1. Installer size  2. Sidecar staleness / version pinning  3. Auto-update (manifest merging platforms, signing requirement)
4. Windows process tree / exit-together provability  5. Dev loop  6. Toolchain availability here and in CI
7. Surface area / attack surface for a tool that holds API keys and private notes

## Options
A. Tauri 2 (Rust shell, system WebView2, few MB overhead, tauri-plugin-single-instance, tauri-plugin-updater with latest.json multi-platform manifest requiring a minisign keypair, NSIS/MSI bundler; Job Object via the `windows` crate).
B. Electron (bundled Chromium ~80-100 MB overhead, electron-builder/NSIS, electron-updater with latest.yml per platform, single-instance lock built-in; Job Object needs a native addon or helper trick since Node has no direct API; JS-only shell).

Both wrap the same PyInstaller sidecar (~100+ MB regardless).

Give: the decision (A or B), reasons per criterion, and main risks to mitigate. Be concise (<300 words).
