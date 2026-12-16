---
title: "v0.3: a chat that shows its work"
status: completed
priority: P1
---

Design: `design/Main.dc.html`, `ChatWorking`, `ChatDetails`, `ChatAsk` and `StepsOptionB`. The owner chose style A on 2026-12-11: a box that opens, with "View details" on each step. `StepsOptionB` is kept only for reference.

| # | Change | Notes |
|---|---|---|
| 1 | Thinking streams live above the answer, then folds to "Thought for 4 seconds, used 2 tools" | Needs change 2 |
| 2 | OpenAI models move to OpenAI's newer Responses API | The framework docs say GPT-5.4 and later refuse tools on the old API while thinking is on, and that the old API ignores the request for a thinking summary |
| 3 | One row per tool call: plain name, tool id, short result, "View details" | Replaces the plain "Using/Used" lines and the raw step list |
| 4 | Long results: first lines in the chat, "Open full result" in the right panel | Today results are cut at 12,000 characters for the model. Store the full text for the owner, and keep the cut for the model |
| 5 | Workspace panel on the right, open or closed, remembered | Sections: Questions, Activity, Notes used. Attachments and Remembered arrive in v0.4 |
| 6 | The assistant can ask back: buttons, checkboxes or free text | Built on the framework's deferred calls with kind "question" |
| 7 | Approval cards show exactly what will change, before and after | Same approval gate as today, only a better card |
| 8 | Stop button while it is working | |

## Build order

| Task | Changes | Runs with |
|---|---|---|
| A Answers render Markdown (#27) | answers show headings, lists, bold, code and tables; citations stay buttons | B |
| B Thinking and tools on the backend | 2, and the backend side of 1, 4 and 8 | A |
| C Thinking box, tool rows, Stop | 1, 3, 8 | after A and B |
| D Workspace panel, Open full result | 4, 5 | after C |
| E Asking back | 6 | after D |
| F Approval card with before and after | 7 | after E |

## Measured on 2026-12-11 (gpt-5.4-mini, owner's key)

Thinking summaries do stream through the Responses API: 90 pieces, the first after 6.8 seconds. So the box must show "Thinking" and a running clock at once, before any text arrives.

## Rules

- Models that share no thinking show only "Used 2 tools". Never invent a thinking text.
- The thinking text is the provider's summary, and may be empty or in another language than the question.
- Asking back: one question at a time, always with a way to type an answer. Closing the app must not lose the question.
- Below about 1,250 pixels of window width the chat list folds away, so the conversation keeps its space.
- Real streaming only (AGENTS.md rule 3). A test proves the first piece of thinking arrives before the model finishes.

## Check before building

- Confirmed in the installed pydantic-ai 2.77.0: `CallDeferred(kind="question")`, `DeferredToolRequests`, `OpenAIResponsesModel` and `Thinking(summary=...)` exist. No framework upgrade is needed.
- A question must survive an app restart, so don't wait for the answer in memory. End the run with `DeferredToolRequests`, save it with the thread, and start again with `deferred_tool_results` when the owner answers.
- Check that the card is sent through the same live stream as the answer.
- Old chats were saved with the old API. Open and continue one after the switch.

## Done when

- The owner's question "anything urgent" shows live thinking, the tool row and its details.
- A question card and an approval card survive an app restart.
- Works with OpenAI, Anthropic, Google and Ollama, or says clearly what is missing.
- Retested in the installed app.

## Released and retested (2026-12-17)

v0.3.0 was tagged on `adb4599` and published. Its retest found that live thinking never appeared with `gpt-5.4-mini`, which only thinks when asked. Fixed in #41 and released as v0.3.1 on `c5167ad`. The installed v0.3.0 updated itself in 32 seconds, with every table's row count and the notes vault unchanged.

| Check, on the installed 0.3.1 | Result |
|---|---|
| "anything urgent" typed in the app | "Thinking" at once, then "Thought for 4 seconds, used 5 tools", with the summary and each tool's details |
| Thinking before the answer, in the live stream | first thinking at 3.7 s, first answer word at 7.4 s |
| Approval card | before and after shown; nothing changed until approved; other fields kept |
| Approval and question across a restart | both still waiting; the answer resumed the run |
| Chat saved before the Responses API | opened and continued |
| OpenAI, Anthropic, Google, Ollama (run on the 0.3.1 code before its installer existed) | OpenAI works; Anthropic and Google name the missing key; Ollama not running says the provider cannot be reached. None of the three was tried with a working server or key |
| All 7 screens | no page or console errors, no second scrollbar |

`pnpm answers:check` on `main`: 24 of 25 (96%).

Found before release and fixed: with OpenAI's own tool search the answers check fell to 21 of 25 (#39).

## Left for a later version

- The thinking summary shows Markdown marks such as `**` as text.
- A reopened chat keeps the tool rows but not the thinking text.
- One question can list the board several times with different search words.
- "What should I revise today?" can also propose a new task, which waits for approval.
- "Next Monday" can make the assistant ask which date is meant.
- Approval cards: some emoji made of several parts are written out as hidden characters; a change with tens of thousands of hidden characters is slow; right-to-left text around a change can read in the wrong order.
- The thinking box and View details do not write hidden characters out.

