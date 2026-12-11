---
title: "v0.1.4: fix what is broken now"
status: in-progress
priority: P1
---

No new design needed. Can start at once.

| # | Change | Where |
|---|---|---|
| 1 | One scrollbar, not two (cause below) | `frontend/src/ui/shell.css` |
| 2 | Note search: try all words first, then any word, matching word beginnings, best match first | `backend/src/studiolo/storage/search.py` (`match_query` is shared with the notes list filter, so check both) |
| 3 | Librarian retries with simpler words before saying "not found" | `librarian.yaml` |
| 4 | Command line prints UTF-8 when piped | `studiolo.cli` |
| 5 | Model list: hide voice and search-only models, put dated copies last | `agents/model_catalog.py` |
| 6 | Show "Downloading update…" | `desktop/src-tauri/src/main.rs` |

## The double scrollbar

- **Cause, reproduced on the installed v0.1.3:** the hidden screen-reader line for pop-up messages (`.sr` in `ui/toast.tsx`) sits just below the app frame. It makes every page 1 pixel taller than the window (841 in 840), so Windows draws a second, full-height scrollbar. Seen on Chat, Settings and Library.
- **Fix:** pin `.sr` to the top left. Tested on the live page: the page height went back to exactly the window height.
- **Test:** a browser check that no screen is taller than the window, at two window sizes. The messages area must stay the only thing that scrolls in a chat.

## Done when

- No screen has a second scrollbar, and the check runs in CI.
- 20 test questions (English and Vietnamese) find the right note at least 18 times, and unrelated questions still get "not in your notes".
- `studiolo note list --json` with Vietnamese text works when piped.

Risk: matching any word returns weaker notes. Keep the ranking, and test the "not in your notes" answer.
