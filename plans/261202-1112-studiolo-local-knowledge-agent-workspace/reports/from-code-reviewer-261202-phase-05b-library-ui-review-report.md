# Code review: phase 05 part B, Library UI (2026-12-02)

Reviewer: code-reviewer subagent. Checks: `pnpm check` exit 0, e2e 13 passed + 1 skipped, design-check 0 anti-patterns, tsc clean, vitest 28.
Security is clean:
- no HTML injection path in the Markdown renderer; only http(s) links, with noopener;
- `source_url` is shown as text only;
- the token never reaches JS (`document.cookie === ""`);
- 202 approvals are surfaced honestly.

| ID | Sev | Finding | Fix |
|---|---|---|---|
| 1 | High | Single-slot toast: any toast silently drops a pending Undo | Queue; Undo toasts are never preempted |
| 2 | High | Undo not keyboard-reachable in 8 s; no pause (WCAG 2.2.1) | Pause on hover/focus; focus management; Ctrl+Z |
| 3 | High | Navigating while editing silently discards the draft; conflict "Reload" loses text | Dirty guard; copy/save-as-new on conflict |
| 4 | Med | Undo navigates the user back to the Library | No navigation; "Restored · Open" |
| 5 | Med | Delete flashes "no longer exists" | Clear selection before refetch |
| 6 | Med | Capture poll never stops without a model; no in-flight guard | Bounded poll + "waiting for a drafting model" |
| 7 | Med | Buttons inside the aria-live region | Message only in the live region |
| 8 | Med | Tabs lack roving tabindex/arrow keys | Implement the pattern |
| 9 | Med | Palette combobox ARIA details | Fix |
| 10 | Med | Loopback capture e2e can pass vacuously; skipped placeholder | Deterministic assert; real capture→draft e2e via test-only entrypoint |
| 11 | Med | Every search keystroke adds browser history | `replace` for q/sort |
| 12–17 | Low | Markdown edge cases, 200 cap, SSE reconnect refetch, temp-dir cleanup, biome warnings, file size | Fix 13, 14, 15, 16 |

Decision (controller): use a test-only e2e entrypoint around `create_app` injection (`backend/tests/e2e_server.py`), never an env switch read by `serve`.
