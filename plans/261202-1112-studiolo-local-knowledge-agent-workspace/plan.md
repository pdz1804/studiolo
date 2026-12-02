---
title: "Studiolo - local-first knowledge, tasks and agent workspace"
description: "PRD, impeccable UI design, then 7 build waves for a local app where learning notes, a kanban board and extensible agents share one Action Registry."
status: in-progress
priority: P1
tags: [product, prd, design, agents, local-first, python, react]
blockedBy: []
blocks: []
created: 2026-12-02
---

# Studiolo plan

Repo: this folder lives in the studiolo repo (`plans/`), versioned with the code. Phase frontmatter is the status source for /plans-kanban.
PRD artifact: https://claude.ai/artifact/JdAwjt6ZNedEd2o2Jz9uK2 (source `artifacts/studiolo-prd.html`). Codex review: `reports/codex-prd-review-261202-studiolo-report.md` (REVISE → applied).
Rule: one `/cook` per wave. On 2026-12-02 the owner authorized running all remaining waves in a self-paced `/loop`: after each wave, update this table and the phase frontmatter, commit locally (no push), and report back. A "stop" from the owner halts the loop.
Design: 02 Vở Ô Li Notebook, light only (`DESIGN.md`, `concept/studiolo-app.html`).

## Phases

| Phase | Name | Status |
|-------|------|--------|
| 1 | [Name + PRD](./phase-01-name-and-prd.md) | Completed |
| 2 | [Impeccable design](./phase-02-impeccable-design.md) | Completed |
| 3 | [Repo foundation](./phase-03-repo-foundation.md) | Completed |
| 4 | [Core kernel](./phase-04-core-kernel.md) | Completed |
| 5 | [Library + Capture](./phase-05-library-and-capture.md) | Completed |
| 6 | [Board](./phase-06-board.md) | Pending |
| 7 | [Agent runtime + Chat + MCP](./phase-07-agent-runtime-chat-mcp.md) | Pending |
| 8 | [Skills + Automations](./phase-08-skills-automations.md) | Pending |
| 9 | [Desktop shell](./phase-09-desktop-shell.md) | Pending |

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

Dependencies: 03 → 04 → {05, 06} → 07 → 08 → 09.
