# Code review: lane 7B, failed captures in To review (2026-12-02 23:05)

Branch `worktree-agent-a128131f555f58b3c` @ 03bd90b (base 98d4a26). `pnpm check` and `pnpm design-check` pass. No critical or high findings.

Verified clean:
- Reasons come only from a fixed catalog; raw text (hosts, IPs) goes to the log only.
- Retry re-runs the full SSRF guard (DNS, blocked addresses, deadline, encoding, size).
- Retry and dismiss are conditional updates, so a double click is safe.
- The new actions are exposed to humans only, not to agents or MCP.
- Events go through the outbox.

| ID | Sev | Finding | Fix sent |
|---|---|---|---|
| M1 | Med | A list error shows "Nothing to review" | Guard on errors; count keeps last value |
| M2 | Med | Focus lost after Retry/Dismiss | Move focus to next row/heading + e2e |
| M3 | Med | Retry result only in a toast | Confirm polite live region |
| M4 | Med | Restart mid-retry can run Distill twice | Conditional claim in resume |
| M5 | Med | N+1 + silent 200 cap under-reports count | Joined query + total |
| L1 | Low | TLS failure reported as "refused" | Own reason |
| — | — | Migration 0003 collides with Board's | Final order: 0003 capture failures, 0004 board, 0005 profiles |
