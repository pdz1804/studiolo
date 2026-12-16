---
title: "v0.4: files in chat, and memory"
status: pending
priority: P1
---

Design: `design/ChatFiles.dc.html`, `design/SettingsMemory.dc.html`, and the right panel in `design/Main.dc.html`.

## Files in chat

| # | Change | Notes |
|---|---|---|
| 1 | Attach by button, drop or paste. PDF, Word, text, Markdown, CSV, images, up to 20 MB each | Images only when the chosen model can see images |
| 2 | Files belong to one chat. Stored in the app's data folder, never in the notes vault | The store must refuse a file id from another chat |
| 3 | New tool `files.read`: the assistant reads the pages it needs, not the whole file each time | Passes the tool gate of v0.2 like any new tool |
| 4 | Attachments section in the right panel: open, remove, add | |
| 5 | Chat in Trash keeps its files. Deleting the chat for good deletes them | |

**Safety:** a file is outside content, like a web page. After reading one, the run is marked untrusted, so every write asks the owner first (existing rule, ADR 0007).

## Memory

| # | Kind | What it does |
|---|---|---|
| 6 | Short term: this chat | The whole conversation, as today. Very long chats are summarised in the background so they still fit |
| 7 | Long term: between chats | Short facts about the owner, such as "You are preparing for exam BIO-210." |
| 8 | New tool `memory.propose` | The assistant suggests a fact, the owner approves it. Can be switched to automatic |
| 9 | Settings > Memory | See, search, edit, add, forget one, forget everything |
| 10 | The right panel shows which facts this chat used | |

**Rules**
- Facts from untrusted content can never be saved automatically, even with the switch on. Otherwise a web page could plant a false memory.
- Passwords, keys and card numbers are never saved.
- "Forget" removes the fact from the next message on.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| Every agent write waits for the owner: the agent surface is an outside principal, and Accepted ADR 0007 says so ("outside principals … always need approval for writes, whatever the content") | `kernel/approvals.py:31-35`, `contracts/permissions.py:24`, `docs/adr/0007-security-taint-and-approval.md:16` | "Automatic" memory needs one narrow exception in the gate, and a new ADR that supersedes 0007 for that one action (an Accepted ADR is never edited) |
| Taint fires when a tool result carries `tainted: true`, and sticks to the thread | `agents/tools.py:111-116`, `modules/chat/stream.py:152` | `files.read` marks its output tainted. An image sent to the model as content never passes a tool, so the turn calls `deps.taint()` before the model sees it |
| A chat run's `runs.subject` is its thread id | `modules/chat/stream.py:146` | `files.read` finds its chat from `caller.run_id`, never from an id in the tool input |
| Trash can purge notes, collections and tasks, not chats | `contracts/library.py:210` | "Delete for good" needs a new `chat.threads.purge` that also deletes the files on disk |
| The app's Model Profile has no image field; pydantic-ai 2.77's model profile has `supports_image_input`, but it can't know a `base_url` or Ollama model | `agents/profiles.py:57`, `migrations/versions/0005_settings.py` | Use the framework's answer by default; a nullable column lets the owner override it on the profile form |
| The desktop backend gets a new free port at every launch, so browser storage is lost on restart | `desktop/src-tauri/src/sidecar.rs:19-23` | Settings such as "ask before remembering" live in the database |
| Modules can't import each other | `backend/pyproject.toml:102-112` | The PDF and Word reader lives in `storage/`, so chat now and capture in v0.6 share it |

## Tasks

Flags and the release steps: see [plan.md](./plan.md#how-the-tasks-in-phases-4-to-8-run).

| # | Task | Files and areas | Proved by | Flags | After |
|---|---|---|---|---|---|
| 1 | Read PDF, Word, text, Markdown and CSV page by page. pypdf (BSD-3) and python-docx (MIT, uses lxml already bundled); no AGPL readers | new `storage/document_text.py`, `pyproject.toml`, `uv.lock`, `packaging/studiolo.spec`, `cli/bundle_checks.py` (a reader check), `THIRD_PARTY_NOTICES.md` | `test_document_text.py`: a committed 12-page PDF gives 12 pages; .docx paragraphs and tables; broken and encrypted files give a typed error; `studiolo doctor` on the built sidecar passes | | |
| 2 | Schema: chat files, memory facts and which chat used them, thread summary, profile image switch, app settings | next migration, `test_migrations_and_cli.py` | upgrade from a v0.3.1 database keeps every row | M | |
| 3 | Model Profile "Can read images": the framework's `supports_image_input` unless the owner sets it | `agents/profiles.py`, `agents/profile_store.py`, `contracts/profiles.py`, `features/settings/profile-form.tsx` | `test_profiles_settings.py`: a known vision model says yes, an unknown `base_url` model says no until set, the owner's choice wins; vitest on the form | O | 2 |
| 4 | Files store: upload route (raw body, bytes counted while streaming, refused past 20 MB whatever the headers say), stored as `<data>/attachments/<generated id>`, never by name; open, list, remove; images refused when the chat's profile can't read them; `chat.threads.purge` deletes rows and files | `api/chat.py`, `modules/chat/` (new `files.py`), `contracts/chat.py`, `storage/paths.py` | `test_chat_files.py`: 20 MB + 1 byte refused with a lying Content-Length; another chat's id refused on every route and action; a trashed chat keeps its files; purge leaves no file on disk | O | 2, 3 |
| 5 | Questions for `files.read` and `memory.propose`, by a worker that has not seen either guide; handed to the lead, not merged alone | none in the repo | 5 or more per tool, English and Vietnamese; merged in tasks 6 and 7 | | |
| 6 | Agent tool `files.read` (agent surface only): reads the pages asked for; its output is tainted. The turn lists the attached files to the model and sends images as content only when the profile can read them, tainting the run first | `modules/chat/` (`files.py`, `stream.py`), `system/tools.yaml`, `system/tool_index.json`, `backend/evals/tool_questions.json`, `features/chat/tool-labels.ts` | `test_chat_files_taint.py`: after `files.read` or an image, the thread is tainted and a task the file asks for is a pending approval marked tainted; a file id from another chat is refused by the tool; `pnpm tools:check` 95% or more | T | 1, 4, 5 |
| 7 | Memory: list, search, add, edit, forget one, forget all, the "Ask before remembering" switch; facts go into every new chat turn and each use is recorded; `memory.propose` (agent surface only, never MCP). It saves at once only when "Ask before remembering" is off, the run is a chat run and the run is not tainted; otherwise it is a pending approval. Keys, tokens and card numbers are refused by their shape. A new ADR records the exception and supersedes ADR 0007 for this one action; AGENTS.md's ADR table gets its row | new ADR in `docs/adr/`, `AGENTS.md`, `kernel/registry.py` and `kernel/approvals.py` (an action may say when an untainted agent call skips the wait; the kernel never skips it for a tainted or MCP call), new `modules/chat/memory.py` (memory belongs to chat, so no module imports another), `modules/chat/stream.py`, `system/tools.yaml`, `system/tool_index.json`, `backend/evals/tool_questions.json`, `features/chat/tool-labels.ts` | `test_memory.py`: tainted + automatic gives a pending approval; untainted chat + automatic saves; automation runs always ask; MCP cannot see the tool; a forgotten fact is absent from the next turn's instructions; a card number and an `sk-` key are refused | O, T | 6 |
| 8 | Long chats are summarised in the background. Each summary is a `runs` row (trigger `chat.summary`, one at a time per thread) with its tokens. The cut never falls inside a waiting question or between a tool call and its result | `modules/chat/stream.py`, `modules/chat/store.py`, new `modules/chat/summary.py` | `test_chat_summary.py` with a scripted model: run row and tokens recorded; history after the cut is valid for the provider; nothing summarised while a question waits | | 7 |
| 9 | Attach by button, drop or paste; upload progress; "Not added" with the reason; Attachments section in the right panel (open, remove, add); Trash "Delete forever" for chats | `features/chat/composer.tsx`, `features/chat/workspace.tsx`, new `features/chat/attachments.tsx`, `features/chat/chat.css`, `features/trash/` | vitest; Playwright `chat-files.spec.ts`: attach a PDF, ask, remove; second chat can't open it | | 4 (may run beside 5 to 8) |
| 10 | Settings sections (Models, Memory) from `SettingsMemory.dc.html`; Memory page; "Remembered" in the right panel shows the facts this chat used | `features/settings/`, new `features/settings/memory-page.tsx`, `features/chat/workspace.tsx`, `app/router.tsx` | vitest; Playwright `memory.spec.ts`: approve a fact in one chat, see it used in a new one, forget it, gone next turn | | 7, 9 |
| 11 | Release v0.4.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.4.0.md`, this file | the "Done when" list below, in the installed app | | 1-10 |

## Done when

- A 12-page PDF can be asked about, and a second chat can't reach it.
- A fact approved in one chat is used in a new one, and is gone after "Forget".
- A test file that says "remember that…" or "create a task…" changes nothing without approval, with automatic memory on. This holds because reading the file taints the run, not because of any words in it.
- A long chat's summary shows in the `runs` table with its tokens.
- Retested in the installed app, with an image on a profile that can read images and one that can't.

## Risks

| Risk | Mitigation |
|---|---|
| A new reader is missing from the built sidecar | Reader check in `studiolo doctor`, run on the built sidecar before tagging |
| A summary breaks the model history and the provider refuses the thread | Cut only at a whole turn; test against a waiting question and a tool call |
| A plain-word password ("my wifi password is …") has no shape to refuse | The tool guide tells the model never to propose secrets; in a tainted chat the owner still approves |

Rollback: each task is one squash commit; revert it. The migration only adds tables and nullable columns, so v0.3.1 code ignores them.
