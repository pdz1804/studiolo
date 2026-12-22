---
title: "v0.6: a reason to open it every day"
release: v0.6.0
status: in-progress
---

# v0.6: a reason to open it every day

Scope, design and "Done when" for the release: [phase-06-daily-loop.md](../261211-1330-next-versions-roadmap/phase-06-daily-loop.md). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-8-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | One Markdown renderer with safe links | move `features/chat/answer-markdown.tsx` to `ui/`, delete `ui/markdown.tsx`, `features/library/note-reader.tsx` | - | vitest (from `markdown.test.tsx` and `answer-markdown.test.tsx`): `javascript:`, `file:`, `data:` and relative links render as plain text; a table renders | - | #73 |
| 2 | Keep links on captured pages | `modules/capture/extract.py` | - | `test_capture_links.py`: a page with `javascript:` and relative links stores only absolute web links; each GitHub fixture's draft source holds the README's headings | - | #74 |
| 3 | Capture PDF and arXiv papers | `modules/capture/fetch.py`, `modules/capture/pipeline.py` | 2 | `test_capture_pdf.py` with a local PDF server: text and title captured; 20 MB + 1 byte refused; `test_fetch_ssrf.py` still passes | - | #75 |
| 4 | Board due filter and week counts | `contracts/board.py`, `modules/board/task_actions.py`, `modules/library/` | - | `test_board.py`, `test_recall.py` on the fake clock | O | #76 |
| 5 | Today page | new `features/today/`, `app/router.tsx`, `app/nav-items.ts` | 1, 4 | vitest; Playwright `today.spec.ts` | - | #77 |
| 6 | Weekly digest in one click | `features/today/`, `features/automations/automation-logic.ts` | 5 | vitest; Playwright: one click creates exactly one automation, a second click creates none | - | #78 |
| 7 | A simulated week of notes and reviews | new `backend/tests/test_daily_loop_week.py` | 3, 4 | the test itself | - | #79 |
| 8 | Release v0.6.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.6.0.md`, `plans/261211-1330-next-versions-roadmap/phase-06-daily-loop.md` | 1, 2, 3, 4, 5, 6, 7 | "Done when" in phase-06-daily-loop.md, checked in the installed app | - | #80 |

## Task details

1. One Markdown renderer for answers and notes: tables, task lists, clickable links; no raw HTML; only `http` and `https` links (the desktop window drops every other scheme), opened outside the app with `noopener noreferrer`; pictures stay links and never load
2. Captured pages keep their links, made absolute against the page address; any other scheme is dropped. GitHub repository pages keep their README (three saved pages as fixtures)
3. Capture PDFs (and arXiv `/pdf/` links) up to 20 MB through the v0.4 reader; arXiv `/abs/` pages keep their title and authors
4. Board list filter "due on or before"; a week count action: notes accepted (`review_items.decided_at`) and reviews finished (`recall.graded` events, kept 14 days by `kernel/events.py:20`) in the last 7 days; no migration
5. Today page: notes due for review, tasks due, drafts waiting, approvals waiting (each opens where it is decided), and the week's counts; first item in the sidebar
6. Weekly digest in one click: Today and Automations offer "Turn on weekly digest", which creates the automation from the existing skill; shows "On" when it exists
7. A test week on the fake clock: 10 captures from fixtures, 10 accepted, 5 reviews graded, the week counts show 10 and 5
8. Release v0.6.0
