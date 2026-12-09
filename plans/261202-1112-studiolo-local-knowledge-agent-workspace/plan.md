---
title: "Studiolo - local-first knowledge, tasks and agent workspace"
description: "PRD, impeccable UI design, then 7 build waves for a local app where learning notes, a kanban board and extensible agents share one Action Registry."
status: completed
priority: P1
tags: [product, prd, design, agents, local-first, python, react]
blockedBy: []
blocks: []
created: 2026-12-02
---

# Studiolo plan

Repo: this folder lives in the studiolo repo (`plans/`), versioned with the code. Phase frontmatter is the status source for /plans-kanban.
PRD: [PRD source](artifacts/studiolo-prd.html). Codex review: `reports/codex-prd-review-261202-studiolo-report.md` (REVISE → applied).
Rule: one `/cook` per wave. On 2026-12-02 the owner authorized running all remaining waves in a self-paced `/loop`: after each wave, update this table and the phase frontmatter, commit, push (hooks on, never `--no-verify`), and report back. A "stop" from the owner halts the loop. On 2026-12-02 22:22 the owner asked for speed: independent lanes run in parallel in git worktrees, each merged only after its own review and green gates.
Design: 02 Vở Ô Li Notebook, light only (`DESIGN.md`, `concept/studiolo-app.html`).

## Phases

| Phase | Name | Status |
|-------|------|--------|
| 1 | [Name + PRD](./phase-01-name-and-prd.md) | Completed |
| 2 | [Impeccable design](./phase-02-impeccable-design.md) | Completed |
| 3 | [Repo foundation](./phase-03-repo-foundation.md) | Completed |
| 4 | [Core kernel](./phase-04-core-kernel.md) | Completed |
| 5 | [Library + Capture](./phase-05-library-and-capture.md) | Completed |
| 6 | [Board](./phase-06-board.md) | Completed |
| 7 | [Agent runtime + Chat + MCP](./phase-07-agent-runtime-chat-mcp.md) | Completed |
| 8 | [Skills + Automations](./phase-08-skills-automations.md) | Completed |
| 9 | [Desktop shell](./phase-09-desktop-shell.md) | Completed (v0.1.2 published 2026-12-09; installs, updates itself and works in the installed app) |

## Exit criteria

| Phase | Done when |
|---|---|
| 1 | prd.md + PRD artifact + Codex review applied |
| 2 | PRODUCT.md, DESIGN.md, UI concept artifact, `impeccable detect` clean |
| 3 | monorepo, standards docs, hooks, CI green, MIT, branch protection |
| 4 | registry + events + storage + vault; contract tests green |
| 5 | URL → distilled note → vault; search works |
| 6 | kanban + list, drag + keyboard move, note links |
| 7 | grounded chat w/ citations; Claude Code writes a note via MCP |
| 8 | weekly digest on cron; skill folders hot-load |
| 9 | Windows installer; shell + server exit together |

Dependencies: 03 → 04 → {05, 06} → 07 → 08 → 09. Phase 9's shell and packaging do not depend on 6–8 features, so they start early; its final installer is rebuilt after phase 8.

## Owner decisions (2026-12-02 22:22)

| # | Question | Decision | Lands in |
|---|---|---|---|
| 1 | Where model settings live | **a: Settings page**, stored in the app DB; API keys in the OS keychain, never in the DB | Phase 7 |
| 2 | Failed captures | **a: shown in To review, in detail** (URL, step that failed, reason, time, retry / dismiss) | Phase 7 lane B |
| 3 | Repo visibility | **a: public**, only after a full git-history privacy sweep passes | Release lane |

## Parallel lanes

| Lane | Scope | Isolation | Status |
|---|---|---|---|
| 6 | Board (backend + UI) (merged, review fixed) | branch lane/board | Completed |
| 7A | Model profiles in Settings, agent runtime, chat streaming, agents (merged, review fixed) | worktree | Completed |
| 7B | Failed captures in To review (detailed) (merged 0858457) | worktree | Completed |
| 7C | MCP server + CLI over the same registry (merged a4af101, reviewed: surface-gated approvals) | worktree | Completed |
| 9A | Desktop shell: Tauri 2 + pinned PyInstaller sidecar (Codex gpt-6.1-sol, ADR 0010) + installer (merged, review fixed; installer rebuilt on 211db62, smoke 24/24) | worktree | Completed |
| R | History privacy sweep (clean), licenses + private links fixed; repo PUBLIC 2026-12-02 22:40 with secret scanning + push protection + Dependabot alerts | main | Completed |
| 8 | Skills + automations (merged; review: 0 critical, 5 important + 7 moderate fixed) | worktree | Completed |
