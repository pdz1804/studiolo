# Decision request for Codex (Studiolo, 2026-12-02 22:45)

You are the decider for technical judgement calls on Studiolo (repo `D:\FPT\Demo\studiolo`, local-first knowledge + kanban + agents app; Python 3.12 FastAPI + pydantic-ai backend, React 19/TS frontend, Vở Ô Li design; MIT; GitHub repo currently PRIVATE, owner approved making it PUBLIC after a privacy sweep). The owner does not want questions; decide each item with short reasons. Read-only: do not edit files.

Read first: `AGENTS.md`, `docs/adr/0001-local-web-first.md`, `docs/adr/0002-python-core-react-ui.md`, `plans/261202-1112-studiolo-local-knowledge-agent-workspace/phase-09-desktop-shell.md`, `plans/261202-1112-studiolo-local-knowledge-agent-workspace/reports/from-researcher-261202-history-privacy-sweep-report.md`.

## D1. Private claude.ai artifact links before going public

The history sweep (gitleaks + regex over all 8 commits) found no secrets and no private personal data. It found 9 `https://claude.ai/artifact/<id>` links in tracked files: `concept/directions/studiolo-02-vs-07.html`, `plans/.../phase-02-impeccable-design.md`, `plans/.../plan.md`. They are the owner's private previews (PRD, design concepts). Not secret, but they 404 for anyone else and reveal nothing useful publicly.

Options: (a) keep as is; (b) remove from HEAD in a forward commit (replace with "private preview, not public" or with the in-repo source path); (c) rewrite history with git filter-repo to remove them everywhere.

## D2. Desktop shell (phase 9) — ADR 0010

Options: (A) Tauri 2 + PyInstaller one-folder sidecar; (B) Electron + PyInstaller one-folder sidecar.
Both wrap the existing `studiolo serve` (loopback, per-launch token, serves the built SPA and sets an HttpOnly cookie), so the UI code is unchanged.

Facts on this machine (Windows 11 x64): rustc/cargo 1.91.1 installed; Node 24.2; WebView2 runtime 158 installed; Visual Studio 2022 Community installed (MSVC build tools present via vswhere, `link.exe` not on PATH outside a dev shell); CI runs on GitHub `windows-latest` and `ubuntu-latest`. The Python sidecar (PyInstaller one-folder of FastAPI + pydantic-ai + trafilatura + optional fastembed) is expected to be ~80–150 MB regardless of shell.

Criteria to weigh: installer size and memory; reliability of killing the sidecar process tree when the shell exits (Windows Job Object with KILL_ON_JOB_CLOSE); sidecar version pinning (refuse a stale sidecar); auto-update with one manifest merging all platforms (owner was burned before by a Tauri `latest.json` that dropped platforms, and by stale PyInstaller sidecars); code signing needs; single-instance; dev loop speed; CI build time and toolchain setup; security defaults (CSP, no node integration in the renderer); long-term maintenance for one developer.

## Answer format

```
D1: <a|b|c> — <2–4 reasons>; exact edit to make: <...>
D2: <A|B> — <4–6 reasons>; must-haves for the implementation: <bullets: process-tree kill method, update manifest approach, version pinning, single instance, CSP>; risks to test: <bullets>
```

Phu Nguyen — HCMC, VN
