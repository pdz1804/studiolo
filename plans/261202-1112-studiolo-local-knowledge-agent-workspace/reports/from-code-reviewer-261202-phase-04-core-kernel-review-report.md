# Code review: phase 04 core kernel (2026-12-02)

Reviewer: code-reviewer subagent. Re-ran `pnpm check` (pass) and `pnpm e2e` (6/6). Race findings come from reading the code; no concurrent probe was run.

Verdict: architecture sound (one invoke path, gate unbypassable, parameterized SQL, safe FTS MATCH, constant-time token, real SSE). Fix before building on it:

| ID | Sev | Finding | Fix |
|---|---|---|---|
| H1 | High | No write serialization: checks before the first DML race (expected_hash, idempotency, file exists) | `BEGIN IMMEDIATE` for write units of work + two-thread tests |
| H2 | High | write_note doesn't compare the disk file with the indexed hash (clobbers external edits); reindex TOCTOU | Hash disk bytes → CONFLICT; re-hash at apply |
| M1 | Med | Reindex of empty/unmounted vault wipes the index | Refuse without `force` |
| M2 | Med | Reindex re-dumps frontmatter (loses CRLF/BOM/comments); path swap aborts | Insert missing keys textually; never touch files with an id; two-phase upsert |
| M3 | Med | Windows os.replace PermissionError → 500 | Bounded retry + VAULT_ERROR |
| M4 | Med | Rollback stops at the first failure; suppress skips cleanup | Revert all, raise once |
| M5 | Med | SSE without Last-Event-ID replays all history; no retention | Default cursor = max id; prune |
| M6 | Med | Approve doesn't re-check surface; stale input → 500 | Re-check; APPROVAL_STALE |
| M7 | Med | Windows paths: `:` ADS, reserved names, case | Reject; casefold compare |
| M8 | Med | Partial migration not rolled back; concurrent migrators | Restore from backup on failure; migration lock |
| L1–L6 | Low | websocket scope guard, token file race, frontmatter fence regex, .trash without trashed_at, marker eviction, Idempotency-Key length | Fix L1, L3, L4, L6 length; rest accepted |

Answer to the implementer's question: keep dev data in `<repo>/.studiolo-dev`.
