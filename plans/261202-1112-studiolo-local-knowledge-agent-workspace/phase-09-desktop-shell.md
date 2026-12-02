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
