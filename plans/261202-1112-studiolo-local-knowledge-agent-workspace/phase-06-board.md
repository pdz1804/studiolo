---
title: "Board"
status: in-progress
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
