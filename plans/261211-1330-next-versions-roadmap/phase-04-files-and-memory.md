---
title: "v0.4: files in chat, and memory"
status: in-progress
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
| 6 | Short term: this chat | The whole conversation on screen, as today. Long chats are compacted automatically so they still fit ([spec 0001](../../docs/specs/0001-cost-context-and-compaction.md), stories 4 and 5, "Auto-compact"). No button, switch or threshold |
| 7 | Long term: between chats | Short facts about the owner, such as "You are preparing for exam BIO-210." |
| 8 | New tool `memory.propose` | The assistant suggests a fact, the owner approves it. Can be switched to automatic |
| 9 | Settings > Memory | See, search, edit, add, forget one, forget everything |
| 10 | The right panel shows which facts this chat used | |

**Rules**
- Facts from untrusted content can never be saved automatically, even with the switch on. Otherwise a web page could plant a false memory.
- Passwords, keys and card numbers are never saved.
- "Forget" removes the fact from the next message on.

## Auto-compact

- In the background after an answer, when the context passes 70% of the model's window or 100,000 tokens, whichever is smaller.
- As a guard before sending: if the next request would not fit, compact first and show "Tidying up this chat…".
- An unknown window (Ollama, custom or OpenAI-compatible address, a model genai-prices doesn't know) counts as 8,192 tokens, compacted at the same 70%. Ollama is told to use it. The instructions plus the picked tools must leave usable room in it, or the default is raised.
- On "context too long": compact and send once more, then send without the oldest whole turns.
- If summarising fails, send without the oldest whole turns and try again next turn. The screen keeps every message.
- Never cut while a question waits, or between a tool call and its result. A summary of a tainted chat leaves the chat tainted.
- Each run also records its last request's input tokens.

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

The task table is in [plans/v0.4.0/plan.md](../v0.4.0/plan.md); the GitHub issues it names hold each task's state.

## Done when

- A 12-page PDF can be asked about, and a second chat can't reach it.
- A fact approved in one chat is used in a new one, and is gone after "Forget".
- A test file that says "remember that…" or "create a task…" changes nothing without approval, with automatic memory on. This holds because reading the file taints the run, not because of any words in it.
- A long chat on Ollama or another unknown-window profile still answers, with no error shown and no text silently lost.
- A long chat is compacted without the owner doing anything: the summary shows in the `runs` table with its tokens, every message stays on screen, and no "context too long" error appears.
- Retested in the installed app, with an image on a profile that can read images and one that can't.

Installed v0.10.0, 2026-12-25: Memory add/edit/forget, and a drop event in a browser against the installed engine, passed on a throwaway data folder. Dropping a file into the desktop window is still unrecorded. The image-profile and compaction checks above are still unrecorded because they need a model.

## Risks

| Risk | Mitigation |
|---|---|
| A new reader is missing from the built sidecar | Reader check in `studiolo doctor`, run on the built sidecar before tagging |
| A summary breaks the model history and the provider refuses the thread | Cut only at a whole turn; test against a waiting question and a tool call |
| Ollama ignores the window size it is sent and silently drops text | Checked on a real Ollama in task 8 |
| The summary fails or comes too late and the chat no longer fits | The guard before sending; without a summary, send without the oldest whole turns |
| A plain-word password ("my wifi password is …") has no shape to refuse | The tool guide tells the model never to propose secrets; in a tainted chat the owner still approves |

Rollback: each task is one squash commit; revert it. The migrations only add tables and nullable columns, so v0.3.1 code ignores them.
