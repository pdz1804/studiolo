---
id: "0002"
title: "Queue messages while an answer is being written"
status: accepted
version: "1.1"
created: 2026-12-17
updated: 2026-12-17
target_release: "v0.5.0"
---

# Queue messages while an answer is being written

## Problem

While an answer streams, Enter does nothing and Send is replaced by Stop. A follow-up thought has to wait in the box, one at a time.

## Stories

| # | As the owner I want to | Done when |
|---|---|---|
| 1 | press Enter during an answer and keep typing | the message joins a queue shown above the box, and the box clears |
| 2 | have queued messages sent for me | one at a time, in order, each after the previous answer is saved, with the agent and skill picked when it was queued |
| 3 | fix or drop a queued message | edit returns it to the box; remove deletes it |
| 4 | not wait for a long answer | "Send now" stops the current answer, keeps what was written, and sends that message first |
| 5 | not have messages sent into the wrong moment | the queue pauses, says why, and offers Resume (stories 6 to 8) |
| 6 | stop safely | after Stop or a failed answer, nothing more is sent until Resume |
| 7 | decide first | while a question or an approval waits, nothing is sent; it resumes when answered |
| 8 | stay within budget | at the monthly limit the queue pauses with the budget message, unless the rest of the month is allowed |
| 9 | switch to another chat and back | the queue is still there, paused; nothing is sent to a chat that is not open |

## Rules

- At most 5 queued messages in a chat.
- Each queued message is an ordinary message when sent: its own run, cost, safety marks and auto-compaction.
- A queued message is shown as not sent yet, so it can't be mistaken for part of the conversation.

## Not in scope

- Keeping the queue after the app is closed (closing with a queue asks first).
- Sending while the chat is not open, reordering, and feeding a message into an answer that is already running.

## Assumptions

| Assumption | Why |
|---|---|
| The queue lives in the app window, not the database | An answer is streamed to the open window today; a server-side queue would need runs with nobody watching |
| A waiting approval pauses the queue, although it does not block typing today | A follow-up often depends on the change being made ("now give it a due date") |

## Open for the owner

Nothing.

## Changes

- 1.0 (2026-12-17): first version.
- 1.1 (2026-12-17): an allowed month does not pause the queue.
