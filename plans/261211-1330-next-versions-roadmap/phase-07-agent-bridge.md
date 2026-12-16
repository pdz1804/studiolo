---
title: "v0.7: any coding agent writes into it"
status: pending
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

| # | Task | Files and areas | Proved by | Flags | After |
|---|---|---|---|---|---|
| 1 | `studiolo agent tools` and `studiolo agent call`: the MCP tool list, called as an outside principal (actor `cli-agent`), JSON in and out; its help says writes wait for the owner | `cli/commands.py`, `cli/main.py`, `mcp/server.py` (share the tool list) | `test_cli_agent.py`: a note create returns an approval id and changes nothing; a read returns data; an action not on the `mcp` surface is refused | | |
| 2 | Connect info: the exact command for this install (the frozen executable's full path, or `uv run --project …` from source) and the data folder when it is not the default | a `system.connect.info` action in `kernel/system_actions.py`, `contracts/system.py` | `test_connect_info.py`, frozen and source cases | O | |
| 3 | Client catalogue: one entry per client with its config file, block template, documentation address, date read and "tested" mark; generic MCP stdio JSON and generic CLI entries | new `features/settings/agent-clients.ts` | vitest: every JSON block parses, every TOML block parses, each holds the command from connect info, every entry has an address and a date, only Claude Code, Codex and OpenCode are marked tested | | |
| 4 | Connect an agent section: pick a client, copy its block, see where it goes and how to check it worked | `features/settings/connect-page.tsx`, the section list in `features/settings/settings-page.tsx` | vitest; Playwright: copy gives the full path | | 2, 3 |
| 5 | Approvals in one place: Today's "Waiting for you" lists every pending request with its card; select several and approve or deny. A card that is out of date, or whose exact change could not be found, can't join a batch (it is still decided on its own card); each result is shown per request | `features/today/`, `features/approvals/` | vitest; Playwright `approvals-batch.spec.ts`: three approved at once, one out-of-date card left alone | | |
| 6 | Import a Markdown folder: notes get new ids and go through the write service; title from frontmatter, first heading or file name; tags kept; files already imported (same content) are skipped. UI upload and `studiolo import <folder>`; not on MCP or agents | a `library.import` action, an upload route in `api/`, `cli/commands.py`, `modules/library/` | `test_import.py`: the source folder's files, sizes and times are identical after import; a second import adds nothing; each note has a UUID and an outbox event; a Vietnamese file name survives | O | 1, 2 |
| 7 | Import button in the Library | `features/library/` | vitest; Playwright `import.spec.ts` | | 6 |
| 8 | Search by meaning: a switch under Usage & storage downloads the local model if missing and uses it for notes; progress and size shown; off returns to keyword search | `kernel/kernel.py`, `kernel/embedding_worker.py`, `storage/embeddings.py`, a settings action, `features/settings/usage-page.tsx` | `test_meaning_search.py` with a stub embedder: on, notes embedded with the new model id, hybrid results; off, keyword only; a real-model check (local, not CI) finds an English note from a Vietnamese question | O | 6 |
| 9 | Usage counts new notes this month by who wrote them: you, an agent in the app, an outside agent | the usage action from v0.5, `features/settings/usage-page.tsx` | `test_usage.py` | O | 8 |
| 10 | `docs/mcp.md`: per-client setup from the catalogue, `studiolo agent` and its limit, tested marks | `docs/mcp.md`, `README.md` | review | | 1, 3 |
| 11 | Release v0.7.0, plus the connect check on this machine: from the copied blocks, Claude Code, `codex exec` and the bundled OpenCode CLI each list the tools, search a note and leave a create waiting for approval, each timed | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.7.0.md`, this file | "Done when" in the installed app | | 1-10 |

Tasks 1, 2, 3 and 5 run side by side. Task 7 runs beside 8.

## Done when

- Claude Code, `codex exec` and the bundled OpenCode CLI each connect to the installed app in under a minute from the copied block, and a write from each waits for approval.
- Every other client block names its documentation page and the date read.
- A write made through `studiolo agent call` waits for the owner's approval, like one made over MCP.
- Several requests are approved in one place; out-of-date ones are left alone.
- An imported folder is unchanged, and importing it again adds nothing.
- With search by meaning on, a Vietnamese question finds an English note.
- Retested in the installed app.

**Owner only:** "20% of new notes come from agents" needs weeks of the owner's own use. Shipped instead: task 9's count by author, so the owner can read the share.

## Risks

| Risk | Mitigation |
|---|---|
| A client changes its config format | The block shows its documentation address and date; the owner can check it |
| The installed path changes after an update | The block is built from the running app, not stored |
| Import of a large folder blocks the app | Imported in the background in batches; progress through the existing live events |

Rollback: revert the task's commit. Import only adds notes; a bad import is undone by deleting them, which Trash already supports.
