---
title: "Library + Capture"
status: pending
priority: P1
---

# Phase 05 — Library + Capture (+ minimal agent loop)

Includes the first Agent Runtime slice, because Distill needs it: one Model Profile, the AI SDK tool loop wrapped with a step budget, persisted runs, approval gate and taint tracking. Also: SourceSnapshot storage, review inbox, note history.

Build: capture.submit (Readability snapshot, untrusted flag), Distill skill/agent (read-only + library.draft), review/accept draft, collections + tags, card/list views, hybrid search.

Validation: e2e — paste URL → draft → accept → .md in vault → found by search.
