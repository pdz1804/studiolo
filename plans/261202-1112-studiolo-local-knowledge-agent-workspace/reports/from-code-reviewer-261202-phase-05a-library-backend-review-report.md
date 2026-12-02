# Code review: phase 05 part A, Library/Capture/Distiller backend (2026-12-02)

Reviewer: code-reviewer subagent. Backend green (ruff, pyright strict 0 errors, import-linter, pytest 193 passed at 94.19% coverage). e2e 9/9. `pnpm check` was red only on frontend biome formatting from two concurrent agents.

Verified clean:
- SSRF: the IP is pinned at connect time, every redirect hop is re-checked, `trust_env=False`, and loopback can only be allowed in code.
- Taint/approval: `library.draft` writes only a pending review row; accept and reject are human-only surfaces; the step budget holds; runs are written while they stream.
- CRUD, search (escaped FTS, đ folding, RRF, versioned embeddings), cookie auth (HttpOnly, SameSite=Strict, Origin required on unsafe methods), SPA path traversal.

| ID | Sev | Finding | Fix |
|---|---|---|---|
| 1 | High | Collections only in SQLite (breaks ADR 0004); path folder goes stale | `collection: <name>` in frontmatter, reindex rebuilds; stop encoding collection in path |
| 2 | Med | 20 s timeout is per-operation, not total (slow drip) | Monotonic total deadline |
| 3 | Med | Decompression bomb bounded only after decode | Reject non-identity Content-Encoding |
| 4 | Med | Page title/URL outside `<untrusted_source>`; closing tag not escaped | Move inside, neutralise |
| 5 | Med | DraftInput.source_url unvalidated; run_id/snapshot_id trusted from payload | http(s) only; derive from context |
| 6 | Med | biome formatting red (frontend, both agents) | `biome check --write` at end of 5b |
| 7 | Med | Embedding inside the write lock | Embed after commit via event |
| 8 | Med | "Restore a version" missing (UX spec) | `library.notes.restore_version` |
| 9–14 | Low | Python vector scan, restore-path conflict, stuck captures, Anthropic base_url, importlib change, file length | 11, 12 fixed; others noted |

Controller decisions: store the collection by name; harden the index cookie with a Sec-Fetch-Site check.
