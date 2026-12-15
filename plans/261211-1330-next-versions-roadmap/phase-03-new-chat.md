---
title: "v0.3: a chat that shows its work"
status: in-progress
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
