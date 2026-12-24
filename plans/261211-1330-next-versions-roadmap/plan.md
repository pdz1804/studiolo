---
title: "Studiolo next versions: from working app to daily habit"
description: "Ten small releases. The first five cover the owner's requests of 2026-12-11."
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
| 4 | [v0.4: Files in chat, and memory](./phase-04-files-and-memory.md) | Done: released 2026-12-19 (#60); image-profile, drag/drop and memory/compaction installed retests not recorded; v0.10 task 12 covers the checks that need no paid model |
| 5 | [v0.5: Settings that cover the whole app](./phase-05-settings.md) | Done: released 2026-12-21 (v0.5.0, #71); installed-app retest not recorded; v0.10 task 12 covers the checks that need no paid model |
| 6 | [v0.6: A reason to open it every day](./phase-06-daily-loop.md) | Done: released and retested 2026-12-22 (v0.6.1) |
| 7 | [v0.7: Any coding agent writes into it](./phase-07-agent-bridge.md) | In progress: v0.7.0 released and retested 2026-12-23 (#92); Claude Code connected in the v0.8.0 retest (#100); `codex exec` not tested |
| 8 | [v0.8: Ready for other people](./phase-08-ready-for-others.md) | In progress: v0.8.0 released and retested in the installed app 2026-12-23 (#100); Edge bookmarklet click and dragging the bookmarklet from the desktop window not done (v0.10 task 13 checks the drag and adds a copy-button fallback if needed); owner-only checks not done |
| 9 | [v0.9: Settings that are easy to use](./phase-09-settings-redesign.md) | Done: released and retested 2026-12-24 (#228) |
| 10 | [v0.10: A study loop that fits a week](./phase-10-study-loop.md) | Released 2026-12-25; browser bookmarklet click and desktop-window file drop not yet checked |

| Phase | New design? | Done when |
|---|---|---|
| 1 | No | One scrollbar; 18 of 20 test questions find the right note |
| 2 | No | 95% on both checks, with questions the author hasn't seen |
| 3 | Yes, approved | Live thinking, tool details, right panel, ask-back cards |
| 4 | Yes, approved | Files stay in one chat; facts carry over and can be forgotten |
| 5 | Yes, approved | A theme restyles every screen; usage matches the records |
| 6 | No, built from `DESIGN.md` | A test week on a fake clock ends with 10 accepted notes and 5 reviews, all shown on Today. Owner only: the same in one real week |
| 7 | No, built from `DESIGN.md` | Claude Code, `codex exec` and OpenCode each connect in under a minute from the copied setup; other clients get setup from their docs. Owner only: 20% of new notes come from agents |
| 8 | No, built from `DESIGN.md` | A fresh install with no key reaches a first accepted note through the guide alone. Owner only: 3 people still use it after 2 weeks; a paid signing certificate; trademark clearance |
| 9 | Yes, approved | Menu beside content on the production build at desktop width and at 800 px; usage charts and CSV for any date range; every tab follows its design and keeps its controls; README and docs name the new pages |
| 10 | Yes, approved | Today shows real goals, defined week-strip values and one next action; Inbox has three panes with verified claim marks; Recall asks before reveal; questions travel with drafts; coding-session lessons are proven by a headless run; every screen works at 800 px in all four themes; v0.10 release retests the v0.4 and v0.5 checks that need no paid model in the installed app and the browser bookmarklet drag/click from the desktop window |

Phases 6 to 8 have no drawn screens. They use only the tokens and components in `DESIGN.md`, with no new visual direction. Phase 9 has approved designs in [plans/v0.9.0/design/](../v0.9.0/design/). Phase 10 has designs in [plans/v0.10.0/design/](../v0.10.0/design/) (Today light and dark, Inbox, Recall question and answer); only Today has a dark picture. "Owner only" checks need the owner's real use, money or a lawyer; each phase file says what ships instead.

Order: phases 1 and 2 need no design, so they come first. Phase 2 comes before 3 and 4 because those add new tools, and every new tool must pass its check.

Stop rule: if phase 6 ships and fewer than 5 notes a week are accepted for two weeks, find out why before building phase 7. The owner set this aside on 2026-12-17 to build v0.4 to v0.8 in one run (see `docs/decisions/log.md`).

Every version ships with release notes and a retest of the installed app. The owner asked on 2026-12-11 to build all versions without pausing: each one is released, tested in the installed app and correct before the next starts.

## How the tasks in phases 4 to 10 run

Each release has a task table in `plans/vX.Y.Z/plan.md`, mirrored as GitHub issues with `pdz track`. One task = one Sonnet worker, one worktree from `main`, one PR, a Sonnet review, green CI, squash merge.

- **Shared:** M = adds a migration, O = changes the OpenAPI contract and the generated client (and adds the wrappers for its new actions to `frontend/src/api/actions.ts`, so UI tasks never edit that file), T = changes `system/tools.yaml`, `system/tool_index.json`, `backend/evals/tool_questions.json` or `frontend/src/features/chat/tool-labels.ts`. Two tasks that share a flag or a file never run at the same time. Migrations take the next free number when the task starts.
- **"Depends on"** lists the tasks that must be merged first. Tasks with nothing in common may run side by side.
- **New agent tool:** a separate worker writes at least 5 test questions (English and Vietnamese) from one sentence about the tool's purpose, before it sees the guide, and hands them to the lead outside the repo. They are merged in the same PR as the tool (a question for a tool that does not exist yet fails `pnpm tools:check` in pre-push and CI), and never copied into `examples`. In that PR: the guide, `pnpm tools:index`, `pnpm tools:check` (95% or more), and a label in `tool-labels.ts`.
- **Release (last task of every phase):** bump the version and add `docs/releases/v<version>.md`; `pnpm check`; `pnpm answers:check` when agents, tools or instructions changed; build the sidecar and run `studiolo doctor` on it (smoke runs in CI only, never locally); tag, let `release.yml` build the installer with its update signature, publish the draft; back up the owner's data folder, let the installed app update itself, retest the main screens and this phase's "Done when" in it, delete the backup copies; set the phase to `completed` with its results.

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
| Any coding agent can write into it, not only Claude Code and Codex (2026-12-17) | v0.7 |
| Build v0.4 to v0.8 in one go, without reports between versions (2026-12-17) | v0.4 to v0.8 |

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
