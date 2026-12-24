---
title: "v0.7: any coding agent writes into it"
release: v0.7.0
status: in-progress
---

# v0.7: any coding agent writes into it

Scope, design and "Done when" for the release: [phase-07-agent-bridge.md](../261211-1330-next-versions-roadmap/phase-07-agent-bridge.md). This file holds the tasks only; GitHub issues hold their state.
Flags and how tasks run: [plan.md](../261211-1330-next-versions-roadmap/plan.md#how-the-tasks-in-phases-4-to-10-run).

## Tasks

| # | Task | Files | Depends on | Done when | Flags | Issue |
|---|---|---|---|---|---|---|
| 1 | Command line for outside coding agents | `cli/commands.py`, `cli/main.py`, `mcp/server.py` (share the tool list) | - | `test_cli_agent.py`: a note create returns an approval id and changes nothing; a read returns data; an action not on the `mcp` surface is refused | - | #82 |
| 2 | Connect info with the installed command path | a `system.connect.info` action in `kernel/system_actions.py`, `contracts/system.py` | - | `test_connect_info.py`, frozen and source cases | O | #83 |
| 3 | Catalogue of coding agent clients | new `features/settings/agent-clients.ts` | - | vitest: every JSON block parses, every TOML block parses, each holds the command from connect info, every entry has an address and a date, only Claude Code, Codex and OpenCode are marked tested | - | #84 |
| 4 | Connect an agent settings section | `features/settings/connect-page.tsx`, the section list in `features/settings/settings-page.tsx` | 2, 3 | vitest; Playwright: copy gives the full path | - | #85 |
| 5 | Approve several requests in one place | `features/today/`, `features/approvals/` | - | vitest; Playwright `approvals-batch.spec.ts`: three approved at once, one out-of-date card left alone | - | #86 |
| 6 | Import a folder of Markdown notes | a `library.import` action, an upload route in `api/`, `cli/commands.py`, `modules/library/` | 1, 2 | `test_import.py`: the source folder's files, sizes and times are identical after import; a second import adds nothing; each note has a UUID and an outbox event; a Vietnamese file name survives | O | #87 |
| 7 | Import button in the Library | `features/library/` | 6 | vitest; Playwright `import.spec.ts` | - | #88 |
| 8 | Search by meaning | `kernel/kernel.py`, `kernel/embedding_worker.py`, `storage/embeddings.py`, a settings action, `features/settings/usage-page.tsx` | 6 | `test_meaning_search.py` with a stub embedder: on, notes embedded with the new model id, hybrid results; off, keyword only; a real-model check (local, not CI) finds an English note from a Vietnamese question | O | #89 |
| 9 | Count new notes by who wrote them | the usage action from v0.5, `features/settings/usage-page.tsx` | 8 | `test_usage.py` | O | #90 |
| 10 | MCP setup for each client | `docs/mcp.md`, `README.md` | 1, 3 | review | - | #91 |
| 11 | Release v0.7.0 | `package.json`, `backend/pyproject.toml`, `docs/releases/v0.7.0.md`, `plans/261211-1330-next-versions-roadmap/phase-07-agent-bridge.md` | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 | "Done when" in phase-07-agent-bridge.md, checked in the installed app | - | #92 |

## Task details

1. `studiolo agent tools` and `studiolo agent call`: the MCP tool list, called as an outside principal (actor `cli-agent`), JSON in and out; its help says writes wait for the owner
2. Connect info: the exact command for this install (the frozen executable's full path, or `uv run --project …` from source) and the data folder when it is not the default
3. Client catalogue: one entry per client with its config file, block template, documentation address, date read and "tested" mark; generic MCP stdio JSON and generic CLI entries
4. Connect an agent section: pick a client, copy its block, see where it goes and how to check it worked
5. Approvals in one place: Today's "Waiting for you" lists every pending request with its card; select several and approve or deny. A card that is out of date, or whose exact change could not be found, can't join a batch (it is still decided on its own card); each result is shown per request
6. Import a Markdown folder: notes get new ids and go through the write service; title from frontmatter, first heading or file name; tags kept; files already imported (same content) are skipped. UI upload and `studiolo import <folder>`; not on MCP or agents
7. Import button in the Library
8. Search by meaning: a switch under Usage & storage downloads the local model if missing and uses it for notes; progress and size shown; off returns to keyword search
9. Usage counts new notes this month by who wrote them: you, an agent in the app, an outside agent
10. `docs/mcp.md`: per-client setup from the catalogue, `studiolo agent` and its limit, tested marks
11. Release v0.7.0, plus the connect check on this machine: from the copied blocks, Claude Code, `codex exec` and the bundled OpenCode CLI each list the tools, search a note and leave a create waiting for approval, each timed
