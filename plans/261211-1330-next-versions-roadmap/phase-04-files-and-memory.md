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

## Done when

- A 12-page PDF can be asked about, and a second chat can't reach it.
- A fact approved in one chat is used in a new one, and is gone after "Forget".
- A test file that says "remember that…" or "create a task…" changes nothing without approval.
- Retested in the installed app.
