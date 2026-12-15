---
title: "v0.2: the assistant finds its own tools, and a check proves it"
status: completed
priority: P1
---

No new design needed. Comes before the new chat, because v0.3 and v0.4 add tools and every new tool must pass this check.

## The owner's rules (2026-12-11)

| # | Rule | How |
|---|---|---|
| 1 | Every tool has its own id and a good description | Registry id, what it does, when to use it, when not to, and example questions in English and Vietnamese. The build fails if one is missing |
| 2 | A small embedding model turns every tool into numbers, kept in a file | `backend/src/studiolo/system/tool_index.json`, with model name, size and a fingerprint of each description (ADR 0008) |
| 3 | On every message, first pick the tools, then start the assistant | Compare the question with the file, load the best matches plus a small always-on set |
| 4 | New tool: rebuild the file, add test questions, rerun everything | One command, `pnpm tools:check`. CI fails if the file is out of date or a tool has fewer than 5 test questions |
| 5 | The score must stay at 95% or more | Same check on this computer (before push) and in CI |

## How one message works

1. Turn the question into numbers with the small model.
2. Load the 8 closest tools and skills, plus 4 that are always on: search notes, open a note, list tasks, open a task.
3. The assistant decides which to use. If what it needs isn't there, it can search the rest by meaning during the answer.

Step 3 matters: a wrong pick costs one extra step instead of a wrong answer. It also keeps AGENTS.md rule 4, "the model decides intent". The framework supports this: tools marked `defer_loading`, and `ToolSearch` with our own search function. Never use its built-in keyword search, because it breaks Vietnamese words.

Write a new ADR for this, since it changes how agents get their tools.

## First measurements (2026-12-11, 15 tools and skills, 40 questions)

How often the right tool was in the loaded set:

| Setup | OpenAI small model | Local MiniLM (220 MB, Apache 2.0) |
|---|---|---|
| Today's short descriptions, best 5 | 27 of 40 | 20 of 40 |
| Descriptions in both languages, best 5 | 31 of 40 | 27 of 40 |
| Plus example questions, best 5 | 36 of 40 | 36 of 40 |
| Plus example questions, best 8 | 38 of 40 | 39 of 40 |
| Plus the 4 always-on tools, best 8 | 39 of 40 | 40 of 40 |

**Don't read the last rows as a real score.** The same author wrote the questions and the examples, and wrote the examples after seeing the first misses. They show that example questions help a lot, and that the local model can keep up. A fair number needs new questions written by someone else.

With 15 tools, loading 8 to 12 saves little. The gain grows as tools are added.

## Two checks, both at 95%

| Check | What it measures | Where it runs |
|---|---|---|
| Tool pick | Is the right tool in the loaded set? | Every push and in CI. Free and offline with the local model |
| Whole answer | Did the assistant do the right thing, judged by the saved result? | Before each release, with a real key. Costs tokens |

The second check is needed because a right tool can still give a wrong result. In the trial, "Keep this for later" used the right tool but saved a weekly digest.

**Test questions:** at least 5 per tool, in both languages, written by a Codex worker who doesn't see the descriptions or examples. They are never copied into the examples. With 75 questions, 95% allows 3 misses. Also test questions that need no tool.

## Other changes

| # | Change | Where |
|---|---|---|
| 6 | New default assistant "Studiolo" that can reach all agent tools. The five specialists stay, reachable with `@` | `system/agents/`, `newChatAgent` in `chat-page.tsx` |
| 7 | Skills are found the same way as tools, and loaded when they fit | `agents/runtime.py` |
| 8 | Clearer `library.draft` description, so "keep this for later" saves that text | `modules/library/review_actions.py` |

## Trial of the assistant itself (gpt-5.4-mini, one run, 10 questions)

| Design | Right outcome | Input tokens |
|---|---|---|
| Today: Librarian with 5 fixed tools | 2 of 10 | 26,767 |
| All tools, found by keyword search | 7 of 10 | 37,735 |
| All tools visible, plus a skill list | 9 of 10 | 58,380 |

The new design must beat 9 of 10, or at least match it with fewer tokens. If it doesn't, a Codex worker decides what to change. Don't stop to ask the owner.

Questions: What should I revise today? / Mình còn việc gì chưa làm? / Remind me to read the Raft paper by Friday / Mình đang có ghi chú về những chủ đề nào? / Chuyển việc học exam BIO-210 sang Doing / Do any of my tasks use the SQLite note? / Viết giúp mình bản tổng kết tuần này / Keep this for later: FastAPI is built on Starlette / Which note should I read before doing the WAL task? / Chào bạn!

## Embedding model: local

Local MiniLM, because the check must test the same model the app uses. It is free, works offline and works with every provider. Cost: about 220 MB more to download. OpenAI's small model needs no download, but needs an OpenAI key and internet on every message, and a key in CI. The owner can overrule this.

## Measured on 2026-12-11, before building

| Check | Result |
|---|---|
| Model file to ship: official 8-bit `onnx/model_quint8_avx2.onnx`, revision `e8f8c211` | 113 MB plus a 9 MB tokenizer; hashes match |
| Same 40 questions, best 8 plus 4 always on | 40 of 40, same as the larger file |
| Time | First load 1.2 s, then about 9 ms per question |
| Memory | About 430 MB while loaded, 66 MB after unloading |
| Hiding tools per message with `PrepareTools`, then finding one through `ToolSearch` | Works in a small test |

## Decisions

- Download the model once into the data folder, pinned and hash checked, not inside the installer. Every update downloads the whole installer, so bundling would add about 120 MB to each one.
- Chat never depends on the model. If it is missing, show every granted tool.
- Load on first use and unload when idle.
- Use `onnxruntime` and `tokenizers` directly, not `fastembed`.
- The question reaches the chat code after the agent is built, so pick the tools in a per-step hook that reads the question from the run state.
- Give the framework's `search_tools` its own description: it finds abilities, it does not search notes.
- Guides live in `system/tools.yaml`. Example questions go only into the index, never into the prompt.
- The stale check compares fingerprints, not vectors, because results differ slightly between processors.
- New agent tools: `board.tasks.update` and `skills.open`.
- Two blind question sets: one for tuning, one sealed for the final score.

## Final result (2026-12-11)

| Check | Result |
|---|---|
| Right tool loaded, 128 questions the author had not seen | 98.4% |
| Right tool loaded, all 415 questions now kept in the repo | 98.6% |
| Whole answer, 24 questions used while building | 24 of 24 |
| Whole answer, 24 questions the author had not seen | 23 of 24 (the miss is fixed) |
| Tokens per question compared with showing every tool | 18% fewer, with 16 tools |
| Real build | 166 MB unpacked, was 84 MB |

What made the difference, in order: example requests per tool, comparing with the three nearest examples instead of one, leaving out quoted text and everything after the first clause, accent-free copies of the Vietnamese examples, and two more tools that are always there (new task, new note).

What only the whole-answer check found: answers from general knowledge without looking in the notes, one column read as the whole board, items written in the other language, and replies in the wrong language.

## Check before building

- Confirmed in the installed pydantic-ai 2.77.0: `ToolSearch(strategy=our function)`, `defer_loading` on single tools, and `PrepareTools`. No framework upgrade is needed.
- Not described in the docs: choosing tools before the first model request. The app already builds its agent for every message (`agents/runtime.py`), so mark the chosen tools as visible and the rest as `defer_loading` there. Prove it with a small test first.
- The Windows build must include the model and its runtime. Measure the real installer size and the extra time per message before going further.

## Done when

- Both checks reach 95% on questions the author of the descriptions has not seen.
- Adding a tool without a description, test questions or a rebuilt file fails the build.
- Retested in the installed app.

## Released and retested (2026-12-14)

v0.2.0 was tagged on `c3d2dc0` and published. The installed v0.1.4 updated itself in 47 seconds, with the same notes, tasks and chats afterwards.

| Check, on the installed sidecar with a fresh data folder | Result |
|---|---|
| Version, doctor, tool finder with the real model | 0.2.0; every doctor check ok |
| First-start download | chat answered while `model.onnx.part` was still downloading; afterwards both files, no `.part`, lock file present |
| New chat | starts with Studiolo; `@` still lists the specialists |
| "Dời hạn sửa xe sang thứ Hai tuần sau" | found "Repair the bike"; a proposal "change T-0001: set the due date to 21 Dec 2026"; nothing changed until it was approved |
| "Make the bike repair a must", approved | priority Must, due date kept |
| "Write my weekly summary" | the weekly digest ran without its slash command |
| One scrollbar on all 8 screens, page errors | pass, none |

Testing the built sidecar before the tag found that approving an agent's edit cleared fields it never mentioned, such as the due date. Fixed before the release in #28. Chat answers still show Markdown symbols (#27), as in v0.1.4.

