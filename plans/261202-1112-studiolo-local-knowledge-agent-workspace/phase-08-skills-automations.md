---
title: "Skills + Automations"
status: completed
priority: P1
---

# Phase 08 — Skills + Automations

## Requirements
- SKILL.md loader for System and Yours skills, with hot reload; a validated manifest grants each skill its allowed actions.
- Skills tab with view / edit / duplicate / delete.
- Automations: cron, app-event and file triggers start agent runs. They run only while the app is open; each missed run executes once on start; failures retry 3 times with backoff.
- Bundled skills: weekly digest and spaced review.

## Validation
- The digest runs on a fake clock in tests.
- A new skill folder appears without a restart.
