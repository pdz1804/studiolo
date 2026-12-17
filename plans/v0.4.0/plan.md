---
title: "v0.4: files in chat, and memory"
release: v0.4.0
status: in-progress
---

# v0.4: files in chat, and memory

Scope, design and "Done when" for the release: [phase-04-files-and-memory.md](../261211-1330-next-versions-roadmap/phase-04-files-and-memory.md). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-8-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | Read PDF, Word, text and CSV page by page | new `storage/document_text.py`, `pyproject.toml`, `uv.lock`, `packaging/studiolo.spec`, `cli/bundle_checks.py` (a reader check), `THIRD_PARTY_NOTICES.md` | - | `test_document_text.py`: a committed 12-page PDF gives 12 pages; .docx paragraphs and tables; broken and encrypted files give a typed error; `studiolo doctor` on the built sidecar passes | - | #105 |
| 2 | Database tables for chat files, memory and settings | next migration, `test_migrations_and_cli.py` | - | upgrade from a v0.3.1 database keeps every row | M | #106 |
| 3 | Model profile setting: can read images | `agents/profiles.py`, `agents/profile_store.py`, `contracts/profiles.py`, `features/settings/profile-form.tsx` | 2 | `test_profiles_settings.py`: a known vision model says yes, an unknown `base_url` model says no until set, the owner's choice wins; vitest on the form | O | #107 |
| 4 | Chat files store: upload, download, delete for good | `api/chat.py`, `modules/chat/` (new `files.py`), `contracts/chat.py`, `storage/paths.py` | 2, 3 | `test_chat_files.py`: 20 MB + 1 byte refused with a lying Content-Length; another chat's id refused on every route and action; a trashed chat keeps its files; purge leaves no file on disk | O | #108 |
| 5 | Blind test questions for files.read and memory.propose | none in the repo | - | 5 or more per tool, English and Vietnamese; merged in tasks 6 and 7 | - | #110 |
| 6 | files.read tool and pictures for the model | `modules/chat/` (`files.py`, `stream.py`), `system/tools.yaml`, `system/tool_index.json`, `backend/evals/tool_questions.json`, `features/chat/tool-labels.ts` | 1, 4, 5 | `test_chat_files_taint.py`: after `files.read` or an image, the thread is tainted and a task the file asks for is a pending approval marked tainted; a file id from another chat is refused by the tool; `pnpm tools:check` 95% or more | T | #56 |
| 7 | Memory facts and the memory.propose tool | new ADR in `docs/adr/`, `AGENTS.md`, `kernel/registry.py` and `kernel/approvals.py` (an action may say when an untainted agent call skips the wait; the kernel never skips it for a tainted or MCP call), new `modules/chat/memory.py` (memory belongs to chat, so no module imports another), `modules/chat/stream.py`, `system/tools.yaml`, `system/tool_index.json`, `backend/evals/tool_questions.json`, `features/chat/tool-labels.ts` | 6 | `test_memory.py`: tainted + automatic gives a pending approval; untainted chat + automatic saves; automation runs always ask; MCP cannot see the tool; a forgotten fact is absent from the next turn's instructions; a card number and an `sk-` key are refused | O, T | #57 |
| 8 | Compact long chats automatically ([spec 0001](../../docs/specs/0001-cost-context-and-compaction.md), stories 4 and 5) | next migration (last request's input tokens on `runs`), `test_migrations_and_cli.py`, `agents/run_store.py`, `modules/chat/stream.py`, `modules/chat/store.py`, new `modules/chat/summary.py`, `contracts/chat.py`, `features/chat/chat-logic.ts`, `features/chat/conversation.tsx` | 7 | `test_chat_summary.py` with a scripted model: after an answer, context past the smaller of 70% of the window and 100,000 tokens is summarised in the background; a request that would not fit is compacted before sending and the chat shows "Tidying up this chat…" (vitest); a failed summary sends without the oldest whole turns and is tried again next turn; no cut while a question waits or between a tool call and its result; a tainted chat stays tainted; every message stays on screen; the summary's run row, tokens and each run's last request input tokens are recorded; no button, switch or threshold | M, O | #58 |
| 9 | Attach files in chat | `features/chat/composer.tsx`, `features/chat/workspace.tsx`, new `features/chat/attachments.tsx`, `features/chat/chat.css`, `features/trash/` | 4 | vitest; Playwright `chat-files.spec.ts`: attach a PDF, ask, remove; second chat can't open it | - | #109 |
| 10 | Memory settings page and remembered facts panel | `features/settings/`, new `features/settings/memory-page.tsx`, `features/chat/workspace.tsx`, `app/router.tsx` | 7, 9 | vitest; Playwright `memory.spec.ts`: approve a fact in one chat, see it used in a new one, forget it, gone next turn | - | #59 |
| 11 | Release v0.4.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.4.0.md`, `plans/261211-1330-next-versions-roadmap/phase-04-files-and-memory.md` | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 | the "Done when" list in phase-04-files-and-memory.md, in the installed app | - | #60 |

## Task details

1. Read PDF, Word, text, Markdown and CSV page by page. pypdf (BSD-3) and python-docx (MIT, uses lxml already bundled); no AGPL readers
2. Schema: chat files, memory facts and which chat used them, thread summary, profile image switch, app settings
3. Model Profile "Can read images": the framework's `supports_image_input` unless the owner sets it
4. Files store: upload route (raw body, bytes counted while streaming, refused past 20 MB whatever the headers say), stored as `<data>/attachments/<generated id>`, never by name; open, list, remove; images refused when the chat's profile can't read them; `chat.threads.purge` deletes rows and files
5. Questions for `files.read` and `memory.propose`, by a worker that has not seen either guide; handed to the lead, not merged alone
6. Agent tool `files.read` (agent surface only): reads the pages asked for; its output is tainted. The turn lists the attached files to the model and sends images as content only when the profile can read them, tainting the run first
7. Memory: list, search, add, edit, forget one, forget all, the "Ask before remembering" switch; facts go into every new chat turn and each use is recorded; `memory.propose` (agent surface only, never MCP). It saves at once only when "Ask before remembering" is off, the run is a chat run and the run is not tainted; otherwise it is a pending approval. Keys, tokens and card numbers are refused by their shape. A new ADR records the exception and supersedes ADR 0007 for this one action; AGENTS.md's ADR table gets its row
8. Long chats are compacted automatically (spec 0001, "Auto-compact"): in the background after an answer, and as a guard before sending. Each summary is a `runs` row (trigger `chat.summary`, one at a time per thread) with its tokens; each run also records its last request's input tokens. The cut never falls inside a waiting question or between a tool call and its result
9. Attach by button, drop or paste; upload progress; "Not added" with the reason; Attachments section in the right panel (open, remove, add); Trash "Delete forever" for chats
10. Settings sections (Models, Memory) from `SettingsMemory.dc.html`; Memory page; "Remembered" in the right panel shows the facts this chat used
11. Release v0.4.0
