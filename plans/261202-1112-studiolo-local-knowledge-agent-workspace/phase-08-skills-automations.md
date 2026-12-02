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

## Result (2026-12-03)
Skills (SKILL.md, System and Yours, hot reload, `/` in chat, attach to agents), automations (cron, app-event and file triggers; missed run once; 3 retries with backoff; every attempt recorded; approval-gated writes), the bundled weekly digest and spaced review, and the Skills tab and Automations page are built. Migration `0007`; ADR 0011. Gates: `pnpm check`, `pnpm design-check` and `pnpm e2e` green. Details, decisions and screenshots: [report](./reports/from-fullstack-developer-261202-phase-08-skills-automations-report.md).
