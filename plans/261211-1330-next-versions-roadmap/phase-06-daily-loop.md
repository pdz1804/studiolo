---
title: "v0.6: a reason to open it every day"
status: completed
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

The task table is in [plans/v0.6.0/plan.md](../v0.6.0/plan.md); the GitHub issues it names hold each task's state.

Tasks 1, 2 and 4 run side by side.

## Done when

- [x] A captured page's links are clickable in the note and open in the system browser; a `javascript:` link in a page is never clickable.
- [x] A PDF link and an arXiv link each give a draft.
- [x] Today lists what is due and waiting, and the week's counts match the database.
- [x] The weekly digest is on after one click.
- [x] The fake-clock week (task 7) passes.
- [x] Retested in the installed app (v0.6.1; results in #80).

**Progress (2026-12-23):** tasks 1 to 7 are merged, v0.6.0 is released and the installed-app retest passed on v0.6.1 (results in #80).

**Owner only:** "10 accepted notes and 5 finished reviews in one real week" needs the owner's own week; not done yet. Shipped instead: task 7, and the week's counts on Today so the owner can read the real number. The stop rule before v0.7 is set aside by the owner (`docs/decisions/log.md`).

Rollback: revert the task's commit. Task 1 is the only one that removes a file; reverting it brings the old note reader back.
