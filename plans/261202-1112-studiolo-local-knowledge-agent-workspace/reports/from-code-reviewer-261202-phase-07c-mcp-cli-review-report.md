# Code review: lane 7C, MCP server + CLI (2026-12-02 22:44)

Branch `worktree-agent-ac7b575b94f78cb9a` @ 84c3c96 (base 98d4a26). Gates green: ruff, pyright 0, lint-imports, pytest 230 passed / 1 skipped. No critical findings.

| ID | Sev | Finding | Fix sent |
|---|---|---|---|
| H1 | High | MCP writes gated only because `_caller()` stamps `tainted=True`; approved MCP notes written as trusted `author="user"` | Gate by surface (agent, mcp); MCP caller untainted; notes keep author + untrusted mark |
| H2 | — | "Branch deletes .github workflows" | **False alarm**: the diff was taken against ae7a54c, but the branch is based on 98d4a26 and never touched .github (verified with merge-base) |
| M1 | Med | MCP can read trashed notes by id (confirmed) | Non-human surfaces refuse trashed notes |
| M2 | Med | Untrusted web content not marked in tool output | `untrusted` field |
| M3 | Med | Token/Origin guard duplicated in api and mcp | Shared module in/below kernel |
| M4 | Med | Shared `mcp.token` file clobbered by two processes | Per-port file, written after bind |
| M5 | Med | Client-supplied snapshot_id on drafts | Derive from context for MCP too |
| L1–L6 | Low | Tool-name assertion, idempotency, SSRF-over-MCP test, CLI approval limit doc, phantom board test | Fixes sent (L3 dedupe deferred) |
