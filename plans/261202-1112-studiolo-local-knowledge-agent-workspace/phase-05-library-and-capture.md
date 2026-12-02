---
title: "Library + Capture"
status: pending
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
