# Code review: phase 6 Board (2026-12-02 23:20)

Branch `lane/board` @ 99db632 (base 2142640).

Gates:
- ruff, pyright, lint-imports: clean.
- pytest: 265 pass, 94.8% coverage.
- biome, tsc: clean.
- vitest: 84 pass.
- design-check: 0 anti-patterns.

No critical findings. Verified sound:
- Server-side `order_key` under `BEGIN IMMEDIATE`; growth ~1 char per 5 inserts at one spot; rebalance past 16 chars.
- Version-based conflicts, with the editor sending only changed fields.
- Approval claim and execute share one transaction.
- Note↔task cascades work.

| # | Sev | Finding | Decision / fix |
|---|---|---|---|
| 1 | High | MCP in PROPOSERS with an ungated gate | Fixed by 7C on main (MCP writes always pend); add a test after merge |
| 2 | High | Whitespace titles stored empty | Strip-validate in contracts |
| 3 | Med | Drop math ignores autoscroll | Use `active.rect.translated` |
| 4 | Med | No-op drop rewrites key + emits event | Early return + test |
| 5 | Med | Repeated identical announcements are silent | Re-announce trick; check toast live region |
| 6 | Med | Esc steals focus from discard prompt | `onClosed` only when the panel really closed |
| 7 | Med | Undo restores at end of column | Reuse previous key when free |
| 8 | Med | Library reads Board tables in SQL | Kept; recorded as debt in system-architecture.md |
| 9 | Med | Trash inner dispatch passes `approved=True` | Assert surface membership |
| 10 | Med | Proposal list sliced at 200 across modules | SQL prefix filter |
| 15 | Low | Red "Blocked" flag vs red-pen rule | Controller: keep; blocked needs the owner, add to DESIGN.md red-pen list |
| L | Low | a11y duplicates, title length, dead code | Fix |
