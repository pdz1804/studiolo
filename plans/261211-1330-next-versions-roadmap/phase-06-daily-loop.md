---
title: "v0.6: a reason to open it every day"
status: pending
priority: P1
---

| # | Change | Why |
|---|---|---|
| 1 | Today page: notes due for review, tasks due, drafts and approvals waiting | Due reviews are shown nowhere, and approvals are split between two screens |
| 2 | Note reader shows tables and clickable links | The owner's saved links are plain text today |
| 3 | Capture PDF and arXiv papers; check GitHub pages give good drafts | Most of the owner's saved links are GitHub; one is arXiv |
| 4 | Weekly digest in one click | The automation exists but has to be built by hand |

No drawn design. Today and the digest button use only `DESIGN.md` tokens and components: view title, rows, tags, the proposition strip for approvals, the red-pen count for what needs the owner.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| Captured pages lose their links: the extractor is not asked to keep them | `modules/capture/extract.py:35-38` | Keep links, then keep only absolute `http`/`https` ones |
| Notes use a small hand-written Markdown reader without tables; chat answers use a full one with no raw HTML | `ui/markdown.tsx`, `features/chat/answer-markdown.tsx` | Notes switch to the answer renderer; one renderer for both |
| The desktop window already sends `http`/`https` links to the system browser and drops every other scheme | `desktop/src-tauri/src/external.rs` | No new desktop code for links |
| Capture refuses PDFs and anything over 5 MB | `modules/capture/fetch.py:24-29` | PDFs up to 20 MB, the same limit as chat files, read by the v0.4 reader |
| Notes due for review, tasks, drafts and approvals all have list actions; the board list has no due-date filter | `modules/library/recall_actions.py:78`, `contracts/board.py:120` | Today reads existing actions; a due filter is added |

## Tasks

| # | Task | Files and areas | Proved by | Flags | After |
|---|---|---|---|---|---|
| 1 | One Markdown renderer for answers and notes: tables, task lists, clickable links; no raw HTML; only `http` and `https` links (the desktop window drops every other scheme), opened outside the app with `noopener noreferrer`; pictures stay links and never load | move `features/chat/answer-markdown.tsx` to `ui/`, delete `ui/markdown.tsx`, `features/library/note-reader.tsx` | vitest (from `markdown.test.tsx` and `answer-markdown.test.tsx`): `javascript:`, `file:`, `data:` and relative links render as plain text; a table renders | | |
| 2 | Captured pages keep their links, made absolute against the page address; any other scheme is dropped. GitHub repository pages keep their README (three saved pages as fixtures) | `modules/capture/extract.py` | `test_capture_links.py`: a page with `javascript:` and relative links stores only absolute web links; each GitHub fixture's draft source holds the README's headings | | |
| 3 | Capture PDFs (and arXiv `/pdf/` links) up to 20 MB through the v0.4 reader; arXiv `/abs/` pages keep their title and authors | `modules/capture/fetch.py`, `modules/capture/pipeline.py` | `test_capture_pdf.py` with a local PDF server: text and title captured; 20 MB + 1 byte refused; `test_fetch_ssrf.py` still passes | | 2 |
| 4 | Board list filter "due on or before"; a week count action: notes accepted (`review_items.decided_at`) and reviews finished (`recall.graded` events, kept 14 days by `kernel/events.py:20`) in the last 7 days; no migration | `contracts/board.py`, `modules/board/task_actions.py`, `modules/library/` | `test_board.py`, `test_recall.py` on the fake clock | O | |
| 5 | Today page: notes due for review, tasks due, drafts waiting, approvals waiting (each opens where it is decided), and the week's counts; first item in the sidebar | new `features/today/`, `app/router.tsx`, `app/nav-items.ts` | vitest; Playwright `today.spec.ts` | | 1, 4 |
| 6 | Weekly digest in one click: Today and Automations offer "Turn on weekly digest", which creates the automation from the existing skill; shows "On" when it exists | `features/today/`, `features/automations/automation-logic.ts` | vitest; Playwright: one click creates exactly one automation, a second click creates none | | 5 |
| 7 | A test week on the fake clock: 10 captures from fixtures, 10 accepted, 5 reviews graded, the week counts show 10 and 5 | new `backend/tests/test_daily_loop_week.py` | the test itself | | 3, 4 |
| 8 | Release v0.6.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.6.0.md`, this file | "Done when" in the installed app | | 1-7 |

Tasks 1, 2 and 4 run side by side.

## Done when

- A captured page's links are clickable in the note and open in the system browser; a `javascript:` link in a page is never clickable.
- A PDF link and an arXiv link each give a draft.
- Today lists what is due and waiting, and the week's counts match the database.
- The weekly digest is on after one click.
- The fake-clock week (task 7) passes.
- Retested in the installed app.

**Owner only:** "10 accepted notes and 5 finished reviews in one real week" needs the owner's own week. Shipped instead: task 7, and the week's counts on Today so the owner can read the real number. The stop rule before v0.7 is set aside by the owner (`docs/decisions/log.md`).

Rollback: revert the task's commit. Task 1 is the only one that removes a file; reverting it brings the old note reader back.
