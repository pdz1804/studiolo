---
title: Automations
description: Start an agent on a schedule, on an app event or when a vault file changes.
---

An automation is a trigger that starts an agent. **Automations run only while Studiolo is open.** A
missed schedule runs once when the app starts.

## Triggers

- **A schedule**: for example every day at 08:00, every weekday at 07:30, every Sunday at 20:00,
  every hour, or your own cron expression (minute hour day month weekday).
- **Something that happens in the app**: a page is captured, a capture fails, you accept a draft, a
  task is created, a task is moved on the Board, or you grade a note.
- **A file that changes in your vault**: pick a folder or file. Hidden folders are never watched.

Then choose the agent, and a skill, an instruction, or both. An agent's changes still wait for your
[approval](chat-agents-skills.md#approvals), and its drafts wait in the Inbox.

## Weekly digest

The **Today** screen can turn on a weekly digest in one step. It runs every Sunday at 20:00 and puts
one draft in the Inbox, built from the week's new notes and finished tasks.
