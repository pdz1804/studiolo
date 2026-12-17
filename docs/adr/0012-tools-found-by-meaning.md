# 0012 — The assistant finds its tools by meaning, and a test guards it

- Status: Accepted
- Date: 2026-12-11
- Deciders: Phu Nguyen (owner: own id and description per tool, vectors kept in a file, tools loaded before the answer, 95% or better on every new tool)

## Context
Agents had a short fixed list of tools. The default chat agent, the Librarian, could search notes but not see what is due or change a task, so it got 2 of 10 everyday requests right. Giving an agent every tool works today, but costs more tokens and gets less accurate as tools are added. Choosing tools by keyword fails for Vietnamese, for mixed languages and for anything phrased in a new way.

## Decision
- **A guide per tool.** `system/tools.yaml` says what each agent tool and System skill does, when to use it and when not to, in English and Vietnamese, with example requests. The model reads the first three. The rest only helps to find the tool. `tools:check` fails when a tool has no guide.
- **An index file.** `system/tool_index.json` holds each guide as vectors, with the model's name and a fingerprint of the texts (ADR 0008). A changed guide makes the check fail until `pnpm tools:index` is run. Freshness is compared by fingerprint, because the same model gives slightly different numbers on different processors.
- **A small local model.** The multilingual MiniLM (Apache-2.0, 8-bit ONNX, about 120 MB) is downloaded once into the data folder, pinned to a revision and checked by hash. It loads on use and unloads when idle. Nothing a person types leaves the computer for this step.
- **Pick first, then answer.** Chat and headless runs start with the granted tools from a list of seven, plus up to eight tools and skills chosen by meaning. The list includes `memory.propose` so the model can consider lasting facts mentioned in passing. Runs with 15 or fewer granted tools show them all. Other deferred tools are available through `search_tools`, which also compares by meaning. The model decides what to call.
- **It never widens.** Candidates are only what the agent was granted, after the `/skill` and untrusted-content limits. Approvals work as before.
- **It never blocks.** Without the model, or if it fails, the agent gets every tool it was granted.
- **A default assistant.** System agent `studiolo` is granted `*`, every action exposed to agents, so a new tool reaches it without an edit. The specialists stay, picked with `@`.
- **Two checks.** `pnpm tools:check` scores questions written by someone who has not seen the guides, and runs before push and in CI; below 95% fails. `pnpm answers:check` asks the real assistant and judges what the app ended up with; it costs tokens and runs before a release.

## Options considered
- **Every tool on every message**: equally right today (24 of 24) but 22% more input tokens with only 16 tools. Kept as the fallback.
- **The framework's keyword tool search**: 7 of 10 in a trial, and it splits Vietnamese words. Rejected.
- **OpenAI embeddings**: needs a key and a connection for every message, and a key in CI. Rejected.
- **The model inside the installer**: adds about 120 MB to every update, because an update downloads the whole installer. Rejected.

## Consequences
- Adding an agent tool means: a guide, at least five test questions, `pnpm tools:index`, `pnpm tools:check`.
- The first start after this version downloads about 120 MB. Until that is done, chat works with all tools.
- While loaded the model uses about 430 MB of memory.
