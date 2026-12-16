---
title: "Studiolo next versions: from working app to daily habit"
description: "Eight small releases. The first five cover the owner's requests of 2026-12-11."
status: in-progress
priority: P1
tags: [product, roadmap]
blockedBy: []
blocks: []
created: 2026-12-11
---

# Studiolo next versions

**Product bet (a hypothesis):** Studiolo turns what you learn into things you do, with AI agents that always ask before they write, on your own computer.
**Main number to watch:** links turned into accepted notes per week. PRD target: 10.
**Design:** source files in [design/](./design/), one per screen.

## Versions

| Phase | Name | Status |
|---|---|---|
| 1 | [v0.1.4: Fix what is broken now](./phase-01-fixes.md) | Done: released and retested 2026-12-11 |
| 2 | [v0.2: The assistant finds its own tools, and a check proves it](./phase-02-agent-finds-its-tools.md) | Done: released and retested 2026-12-14 |
| 3 | [v0.3: A chat that shows its work](./phase-03-new-chat.md) | Done: released and retested 2026-12-17 (v0.3.1) |
| 4 | [v0.4: Files in chat, and memory](./phase-04-files-and-memory.md) | Pending |
| 5 | [v0.5: Settings that cover the whole app](./phase-05-settings.md) | Pending |
| 6 | [v0.6: A reason to open it every day](./phase-06-daily-loop.md) | Pending |
| 7 | [v0.7: Claude Code and Codex write into it](./phase-07-agent-bridge.md) | Pending |
| 8 | [v0.8: Ready for other people](./phase-08-ready-for-others.md) | Pending |

| Phase | New design? | Done when |
|---|---|---|
| 1 | No | One scrollbar; 18 of 20 test questions find the right note |
| 2 | No | 95% on both checks, with questions the author hasn't seen |
| 3 | Yes, approved | Live thinking, tool details, right panel, ask-back cards |
| 4 | Yes, approved | Files stay in one chat; facts carry over and can be forgotten |
| 5 | Yes, approved | A theme restyles every screen; usage matches the records |
| 6 | Not drawn yet | 10 accepted notes and 5 finished reviews in one real week |
| 7 | Not drawn yet | Connected in under a minute; 20% of new notes come from agents |
| 8 | Not drawn yet | 3 people install it without help and still use it after 2 weeks |

Order: phases 1 and 2 need no design, so they come first. Phase 2 comes before 3 and 4 because those add new tools, and every new tool must pass its check.

Stop rule: if phase 6 ships and fewer than 5 notes a week are accepted for two weeks, find out why before building phase 7.

Every version ships with release notes and a retest of the installed app. The owner asked on 2026-12-11 to build all versions without pausing: each one is released, tested in the installed app and correct before the next starts.

## Where each request went

| The owner asked for | Version |
|---|---|
| Streaming thinking, nicer tool calls, "View details" | v0.3 |
| Right panel with what the chat did | v0.3 |
| Attachments section in that panel | v0.4 |
| One scrollbar | v0.1.4 |
| Upload files for one chat only | v0.4 |
| Short and long term memory | v0.4 |
| Themes, spacing, fonts, colours, storage, usage, models | v0.5 |
| Tool ids and descriptions, embeddings in a file, tools loaded before each answer | v0.2 |
| Test set on this computer and in CI, rebuilt with every new tool, 95% or more | v0.2 |
| The assistant can ask back, with a card | v0.3 |

## Evidence (2026-12-11, installed v0.1.3)

| Finding | How we know |
|---|---|
| Until that day no AI run had ever succeeded: 3 of 3 failed, no model set up | `runs` table |
| With a real key the loop works: link to draft in 6.4 s, accept, propose task, approve | Real OpenAI key, temporary data folder |
| Every page is 1 pixel taller than the window, which causes the second scrollbar | Measured on Chat, Settings and Library |
| Chat misses notes that exist. Search needs every word, in the exact same form | "checkpoint" finds 0 notes, "checkpoints" finds 1 |
| Search by meaning is not in the Windows app | No `sqlite_vec` or `fastembed` files installed |
| The command line crashes on Vietnamese text when its output is piped | `note list --json` with "Phở bò" |
| Notes due for review are never listed on screen | Only agents can call `library.recall.due` |
| Only web pages and plain text can be captured, no PDF | `fetch.py` allowed types |
| Claude Code can connect by full path, but the documented command fails | `studiolo` is not on PATH; the handshake by path lists 16 tools |

## Not now
Mobile app, cloud sync, team features, graph view, plugin marketplace. Each is large and none fixes a problem seen in real use.
