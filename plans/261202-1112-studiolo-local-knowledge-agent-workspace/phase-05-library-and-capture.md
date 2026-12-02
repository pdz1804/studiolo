---
title: "Library + Capture"
status: completed
priority: P1
---

# Phase 05 — Library + Capture (+ the first agent loop)

Context: product-ux-spec.md (item model, CRUD matrix), DESIGN.md, concept/studiolo-app.html (Library view), ADR 0003/0007.

## Requirements
- Actions: collections (create, rename, delete → Trash with Undo, restore), notes (list, get, create, update, delete, restore, history), tags, Trash.
- `capture.submit`: fetch the URL, extract with trafilatura, store a SourceSnapshot, mark it untrusted.
- Distiller agent (pydantic-ai) bound to a Model Profile: reads the snapshot and calls `library.draft` only; step budget; the run is persisted; taint propagates to the draft.
- Review inbox: accept (write service → vault) or reject.
- Search: FTS5 keyword with diacritic folding for Vietnamese; vector hybrid when an embedding model is configured.
- UI: the Library from the concept (rail, list, reader with Note / Details / History, Edit / Delete), the capture bar, To review, Trash.

## Validation
- e2e: a local fixture URL → draft → accept → `.md` in the vault → found by search (a scripted test model stands in for the LLM).
- `impeccable detect` is clean on the built UI.

## Result (2026-12-02 22:00)

- Backend (commit ac458ac):
  - Library actions: collections, notes with history and restore-version, tags, Trash, review inbox.
  - SSRF-safe capture.
  - pydantic-ai Distiller that can only create a pending, tainted draft.
  - Collection kept in frontmatter.
  - Hybrid search, with embeddings computed after commit.
  - Cookie token delivery.
- UI:
  - Vở Ô Li shell; Library rail, list and reader (Note / Details / History).
  - Edit with a dirty guard and conflict recovery; Duplicate; Delete with a queued Undo toast (Ctrl+Z).
  - Review inbox, capture with live SSE status, Trash, Ctrl K palette, Settings.
  - Honest empty states for Board, Chat and Agents.
- Gates (re-run by the controller): `pnpm check` exit 0 (216 pytest, 47 vitest, biome clean), `pnpm e2e` 16/16 including a real capture → draft → accept run on a test-only server, `pnpm design-check` 0 anti-patterns.
- Reviews: backend 0 critical / 1 high (collection in the vault) fixed; UI 0 critical / 3 high (Undo toast, keyboard Undo, unsaved edits) fixed. See `reports/` and `reports/screens-05b/`.
- Open: a phone layout that stacks into one long page (list, then reader as separate screens is a later polish); Markdown edge cases (links containing `)`).
