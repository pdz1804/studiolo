---
title: "Board"
status: completed
priority: P1
---

# Phase 06 — Board

Context: product-ux-spec.md, concept Board view, DESIGN.md.

## Requirements
- Tasks: columns inbox / todo / doing / review / done, plus blocked; must / should / could; due date; checklist; fractional `order_key`; links to notes.
- Full view / edit / duplicate / delete → Trash on every task.
- Kanban with dnd-kit and a list view; a keyboard move (Alt + arrows) for every drag.
- Agent proposals (for example "move T-0117 to Doing") arrive through the approval gate and show the red-pen strip.

## Validation
- e2e: a drag move and a keyboard move both persist across reload.
- axe finds no accessibility violations on the Board.

## Result (2026-12-02)

Shipped on main by the Board merge (lane/board c9a3ca5, migration 0004 after 0003).

- Kanban and list views, drag and Alt+arrow moves with announcements, task panel, checklist, comments and note links.
- Agent and MCP create, move and comment pend for approval; Trash restore returns a card to its old place.
- Gates at merge: 313 pytest, 93 vitest, 27 e2e, design-check clean.
- Review: reports/from-code-reviewer-261202-phase-06-board-review-report.md; all High and Medium items fixed.
- Known debt: the Library reads Board tables in SQL (see docs/system-architecture.md).
