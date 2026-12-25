---
title: Connect a coding agent
description: Use Studiolo over MCP or the command line. Changes wait for your approval, drafts wait in the Inbox.
---

A coding agent that speaks MCP, or that can run a command, can read and add to your notes and
board.

## Set it up

Open **Settings > Coding agents**, find your client and press **Copy block**. The block already has
the full path of your installed app, and your data folder when it is not the default. Paste it
where your client keeps its MCP settings.

| Client | Tested with Studiolo |
|---|---|
| Claude Code, Codex, OpenCode | Yes |
| Cursor, VS Code, Gemini CLI, Zed, Cline, other MCP clients | No. The blocks come from their documentation |

Every block and config file path is in [docs/mcp.md](https://github.com/pdz1804/studiolo/blob/main/docs/mcp.md).

## What an agent can do

- **Read** and search notes, tags, collections, notes due for recall and board tasks.
- **Propose** writes: create a note, capture a link, add or change a task. Each one returns an
  approval id and runs only after you approve it.
- **Send a draft** with `library.draft`. It goes to the Inbox and becomes a note only if you accept it.

Agents cannot approve their own requests.

## Without MCP

An agent that can only run commands uses `studiolo agent tools` and `studiolo agent call`. The same
approval rules apply.

The approval gate stops an agent that follows its instructions. It does not stop a program with a
shell on your account from running the plain `studiolo` command as you.

## Lessons from a session

**Settings > Coding agents** also has a lesson block. Paste it into your agent when you want to keep
what you just learned: it sends one short draft to the Inbox, and is told to leave out keys,
passwords and personal data. Studiolo captures nothing by itself and never edits your agent's
config files.
