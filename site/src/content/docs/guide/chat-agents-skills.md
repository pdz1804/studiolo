---
title: Chat, agents and skills
description: Ask about your notes, call agents with @ and skills with /, and approve changes.
---

## Chat

Answers stream in as they are written and cite your notes. Press `Enter` to send and
`Shift` + `Enter` for a new line. A message sent while an answer is running waits in a queue.

You can attach PDF, Word (`.docx`), text, Markdown, CSV and image files, up to 20 MB each. Only
that chat can use them.

## Agents and skills

Type `@` to choose an agent and `/` to choose a skill.

| System agent | What it does |
|---|---|
| Studiolo | The everyday assistant: searches notes, manages tasks, plans reviews, writes drafts |
| Librarian | Answers from your notes and cites them |
| Planner | Turns what you learned into tasks |
| Distiller | Drafts a note from a captured page. It runs by itself |
| Review Coach | Finds notes due for review and proposes a review task |
| Digest Clerk | Writes the weekly digest as a draft |

The system skills are `weekly-digest` and `spaced-review`.

**Agents & skills** lists yours first, then the system ones, which are read-only. An agent has a
name, a purpose, a model profile, instructions and the actions it may use. A skill is a `SKILL.md`
file of instructions that you run by name.

## Approvals

When an agent wants to write, such as adding a task or a note, you see a card with what would
change. **Approve** runs it exactly once. **Deny** runs nothing. Writes influenced by content from
the web always ask, except a draft: it goes to the Inbox without asking and becomes a note only if
you accept it.

## Memory

Studiolo can remember facts about you across chats. It asks before remembering unless you turn
that off, and chats with attachments or web content always ask. **Settings > Memory** lists every
fact, lets you edit or forget one, and has **Forget everything**.

## Cost

**Settings > Usage & budget** shows estimated cost and tokens. You can set a monthly budget; when
it is reached, runs stop until you choose to allow them for the rest of the month.
