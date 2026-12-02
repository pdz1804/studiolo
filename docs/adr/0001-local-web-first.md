# 0001 — Local web app first, desktop shell later

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
A desktop build on Windows brings known traps: stale sidecars, process trees outliving the shell, and updater manifests that overwrite each other. We want a fast loop first.

## Decision
Studiolo runs as a local server on 127.0.0.1 with a browser UI. A desktop shell wraps the same UI in phase 9, chosen by set criteria: installer size, sidecar update behaviour, the auto-updater, and Windows process-tree cleanup.

## Options considered
- Desktop from day one (Tauri or Electron)
- Web app only, forever

## Consequences
One codebase and fast iteration. Desktop risk is isolated in one phase.
