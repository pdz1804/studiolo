---
title: "Studiolo — local-first knowledge + tasks + agent workspace"
description: "PRD, impeccable UI design, then 7 build waves for a local app where learning notes, a kanban board and extensible agents share one Action Registry."
status: in-progress
priority: P1
tags: [product, prd, design, agents, local-first, typescript]
blockedBy: []
blocks: []
created: 2026-12-02
---

# Studiolo — plan

Repo: this folder lives in the studiolo repo (`plans/`), versioned with the code. Phase frontmatter is the status source for /plans-kanban.
PRD artifact: https://claude.ai/artifact/JdAwjt6ZNedEd2o2Jz9uK2 (source `artifacts/studiolo-prd.html`). Codex review: `reports/codex-prd-review-261202-studiolo-report.md` (REVISE → applied).
Rule: one `/cook` per wave; stop and report after each wave (no auto-chaining).

| # | Phase | Status | Exit criteria |
|---|---|---|---|
| 01 | [Name + PRD](phase-01-name-and-prd.md) | completed | prd.md + PRD artifact + Codex review applied |
| 02 | [Impeccable design](phase-02-impeccable-design.md) | completed | PRODUCT.md, DESIGN.md, UI concept artifact, `impeccable detect` clean |
| 03 | [Repo foundation](phase-03-repo-foundation.md) | pending | monorepo, standards docs, hooks, CI green, MIT, branch protection |
| 04 | [Core kernel](phase-04-core-kernel.md) | pending | registry + events + storage + vault; contract tests green |
| 05 | [Library + Capture](phase-05-library-and-capture.md) | pending | URL → distilled note → vault; search works |
| 06 | [Board](phase-06-board.md) | pending | kanban + list, drag + keyboard move, note links |
| 07 | [Agent runtime + Chat + MCP](phase-07-agent-runtime-chat-mcp.md) | pending | grounded chat w/ citations; Claude Code writes a note via MCP |
| 08 | [Skills + Automations](phase-08-skills-automations.md) | pending | weekly digest on cron; skill folders hot-load |
| 09 | [Desktop shell](phase-09-desktop-shell.md) | pending | Windows installer; shell + server exit together |

Dependencies: 03 → 04 → {05, 06} → 07 → 08 → 09.
