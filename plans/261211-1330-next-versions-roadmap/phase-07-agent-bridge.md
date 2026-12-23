---
title: "v0.7: any coding agent writes into it"
status: in-progress
priority: P2
---

The owner asked on 2026-12-17 that this version serve any coding agent, not only Claude Code and Codex.

| # | Change | Why |
|---|---|---|
| 1 | Settings > Connect an agent: ready-to-copy setup for any MCP-capable or CLI-capable coding agent. One block per popular client, plus a generic MCP (stdio) block and a generic command line. Every block carries the full path of the installed app | The documented command fails because `studiolo` is not on PATH, and the owner uses more than two agents |
| 2 | One place to approve several agent requests | Every outside write waits for approval |
| 3 | Import a folder of Markdown notes | The owner already has study notes outside the app |
| 4 | Search by meaning as an optional download | Finds notes across languages; kept out of the installer because of size |

No drawn design. Every screen uses only `DESIGN.md` tokens and components.

## Rules

- **Client formats come from each client's own current documentation.** The task records the page address and the date it was read next to each block. No format from memory.
- **"Tested" only for a client really connected on this machine:** Claude Code, `codex exec` and the bundled OpenCode CLI. Every other block says "from <client>'s documentation, not tested here".
- Popular clients to cover: Claude Code, Codex, OpenCode, Cursor, VS Code (GitHub Copilot), Gemini CLI, Windsurf, Zed, Cline. Drop one whose documentation can't be found; never guess.
- Writes made through `studiolo agent call` are an outside principal's, like MCP: they wait for the owner. The plain CLI stays a human surface. The copied CLI block tells the agent to use only `studiolo agent`.
- **Limit, as `docs/mcp.md` already says:** an agent with a shell can still run the plain CLI (`studiolo note add`, `studiolo approvals approve`) as the owner. The approval guards against a misbehaving agent that follows its instructions, not against one that ignores them.
- Import never changes the source folder and writes every note through the write service.

## Found in the code (2026-12-17)

| Fact | Where | Consequence |
|---|---|---|
| CLI writes run at once, because the CLI is a human surface | `docs/mcp.md` (CLI section), `contracts/permissions.py:24` | A generic CLI block for agents needs its own commands, `studiolo agent tools` and `studiolo agent call <tool> --input <json>`, which call the registry as an outside principal over the same tools MCP exposes |
| The MCP server builds its tools from the actions on the `mcp` surface | `mcp/server.py:158-160` | `studiolo agent` reuses that list, so both stay equal |
| The model that finds tools is already a pinned multilingual model, downloaded once to the data folder, and fits the note embedder's interface | `storage/local_model.py:1-5,161,225`, `storage/embeddings.py:28-36` | "Search by meaning" reuses it. No new package in the installer, no `fastembed` |
| Vectors already record their model id (ADR 0008) | `storage/embeddings.py:129-147` | Switching the embedder re-embeds notes in the background; keyword search works meanwhile |
| The desktop window has no IPC, so there is no folder picker | `desktop/src-tauri/capabilities/default.json` | Import uses the browser's own folder chooser, which reads the files without being able to change them; the CLI reads a folder path |

## Tasks

The task table is in [plans/v0.7.0/plan.md](../v0.7.0/plan.md); the GitHub issues it names hold each task's state.

Tasks 1, 2, 3 and 5 run side by side. Task 7 runs beside 8.

## Done when

- [x] Claude Code connects to the installed app from the copied block, searches, and its note creation waits for approval (connected, searched, note creation waited for approval in the v0.8.0 installed-app retest, #100).
- [ ] `codex exec` connects to the installed app in under a minute from the copied block, and a write from it waits for approval (not tested: the model account it uses was out of quota, #100).
- [ ] The bundled OpenCode CLI connects to the installed app in under a minute from the copied block, and a write from it waits for approval (write waited for approval, #92; #100: connected on the first try in 2 of 2 runs, 17 tools listed, no tool call made in those runs; connection time was not measured, so the under-a-minute part is unproven).
- [x] Every other client block names its documentation page and the date read.
- [x] A write made through `studiolo agent call` waits for the owner's approval, like one made over MCP.
- [x] Several requests are approved in one place; out-of-date ones are left alone.
- [x] An imported folder is unchanged, and importing it again adds nothing.
- [x] With search by meaning on, a Vietnamese question finds an English note.
- [x] Retested in the installed app (v0.7.0; results in #92).

**Progress (2026-12-23):** tasks 1 to 10 are merged, v0.7.0 is released, and the installed-app retest was done on 2026-12-23 (results in #92). Walked from source with a temporary data folder on 2026-12-23: `studiolo agent call` create returned an approval id and changed nothing (note count and vault files unchanged), a read returned data, and an action not on `mcp` was refused; `studiolo mcp` completed the stdio handshake and listed the same 17 tools as `studiolo agent tools`; importing a folder with a Vietnamese file name left its files, sizes and times unchanged, and a second import skipped both files; with search by meaning on, the Vietnamese question "cây xanh tạo thức ăn từ ánh sáng như thế nào" found the English note "How leaves make food" with origin `vector`. Claude Code and `codex exec` were not connected in the v0.7.0 installed-app retest. In the v0.8.0 installed-app retest (#100), Claude Code connected, searched, and its note creation waited for approval; OpenCode connected on the first try in 2 of 2 runs (17 tools listed; no tool call made in those runs); `codex exec` was not tested because the model account it uses was out of quota, so its client-connect "Done when" line stays open.

**Owner only:** "20% of new notes come from agents" needs weeks of the owner's own use; not done yet. Shipped instead: task 9's count by author, so the owner can read the share.

## Risks

| Risk | Mitigation |
|---|---|
| A client changes its config format | The block shows its documentation address and date; the owner can check it |
| The installed path changes after an update | The block is built from the running app, not stored |
| Import of a large folder blocks the app | Imported in the background in batches; progress through the existing live events |

Rollback: revert the task's commit. Import only adds notes; a bad import is undone by deleting them, which Trash already supports.
