# Code review: lane 7A, runtime + chat + agents (2026-12-02 23:25)

Branch `worktree-agent-abd5b51423a151dfb` @ c94d6c1. Reviewed by reading files only, because the shell was broken. Gates are re-run by the fixer.

Verified sound:
- API keys are only in the keychain or the env fallback; nothing reaches the DB, SSE or OpenAPI.
- Grants are enforced at build time and at invoke time.
- Taint persists on the thread and is stored on approvals.
- Streaming is real: a test proves the first frame arrives early.
- The server owns the history.

| ID | Sev | Finding | Fix sent |
|---|---|---|---|
| H1 | High | `agents.restore` id path traversal | Validate id + parent-dir assert |
| H2 | High | Citation numbers restart each turn | Seed sources from thread |
| H3 | High | Distiller toggle is a no-op | Check `agent_enabled` in the pipeline |
| H4 | High | CLI capture ignores Settings profiles | Default to `build_model` |
| M1 | Med | Raw provider error text in SSE + DB | `plain_failure` |
| M2 | Med | Concurrent streams fork history | CONFLICT while a run is running |
| M3 | Med | Same-step write may miss taint | Read taint at invoke |
| M5 | Med | `agents.save` → 500 on blank fields | Validate, INVALID_INPUT |
| M6 | Med | Every token announced to screen readers | Log `aria-live` off + "Answer finished" |
| M7 | Med | Answers paired by index | Pair by id |
| M8 | Med | Migration 0005 second head | Relink to 0004 at merge |
| L1–L7 | Low | Keychain log spam, run-log size, orphan run, cited-only sources, form state, base URL hint, tests | Sent |
