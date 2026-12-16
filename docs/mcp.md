# Use Studiolo from any coding agent

Studiolo ships an MCP server (`studiolo mcp`) and a scripting CLI. Any coding agent that speaks MCP
(Claude Code, Codex, OpenCode, Cursor and others) or can run a command can use them. Both call the
same Action Registry as the web UI (ADR 0005), so an outside agent can search and add to your notes
without a second code path.

The sections below show Claude Code and Codex. Any other MCP client takes the same command,
`studiolo mcp` over stdio, in its own MCP settings.

## What an agent can do

| Kind | Tools | Behaviour |
|---|---|---|
| Read | `search.query`, `library.notes.list`, `library.notes.get`, `library.tags.list`, `library.collections.list`, `capture.get` | Returns data immediately. |
| Write | `library.notes.create`, `capture.submit` | Never runs directly. Returns an **approval id**; the write happens only after you approve it in Studiolo. |
| Draft | `library.draft` | Adds a proposal to the review inbox. Nothing reaches the vault until you accept it. |

Notes are also readable as resources: `studiolo://note/<id>` (Markdown).

Tools are generated from the registry actions exposed on the `mcp` surface. Their names,
descriptions and JSON schemas come from the Pydantic models, so `studiolo mcp` always matches the
app. Board tools appear automatically once the Board actions are exposed on `mcp`.

## Approval behaviour

An MCP client is an outside principal, so every write waits for you, whatever it contains (ADR 0007). A write call
returns a result like:

> Waiting for your approval in Studiolo: library.notes.create was not executed yet. Approval id
> 0194... .

Decide it in the Studiolo UI, or from a terminal:

```bash
studiolo approvals list
studiolo approvals approve <approval-id>
studiolo approvals reject <approval-id> --reason "not now"
```

Approving runs the held call exactly once; rejecting runs nothing. Agents cannot approve their own
requests: `approvals.*` is not exposed on MCP.

An approved note keeps `author: mcp` and is stored as untrusted, so later agents treat it as data,
not instructions. Tool results and note resources that carry untrusted content start with an
"Untrusted content" notice. Agents and MCP clients cannot open trashed notes.

**Local-first limit:** any local process running as you can run `studiolo approvals approve`, so
the approval is a guard against a misbehaving agent, not against malware on your own account.

## Claude Code

```bash
claude mcp add studiolo -- studiolo mcp
```

If `studiolo` is not on your PATH, use `uv`:

```bash
claude mcp add studiolo -- uv run --project /path/to/studiolo/backend studiolo mcp
```

## Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.studiolo]
command = "studiolo"
args = ["mcp"]
```

## Data directory and the running app

`studiolo mcp` uses the same data directory as `studiolo serve` (override with `STUDIOLO_HOME`).
SQLite runs in WAL mode, so both can be open together; schema migrations take a cross-process lock,
so the two never migrate at once. Approving a request in the UI runs it in the app's process.

## Streamable HTTP (opt-in)

```bash
studiolo mcp --http --port 8765
```

- Binds to `127.0.0.1` only.
- Needs the per-launch token, printed on startup and written (user-only) to `mcp-<port>.token` in the data
  directory once the port is bound: send `Authorization: Bearer <token>`. The file is removed on exit, only if it is still this launch's token.
- Rejects any `Origin` or `Host` that is not this loopback address (DNS-rebinding defence).

Endpoint: `http://127.0.0.1:8765/mcp`.

## CLI

The CLI is a human surface: its writes run directly, but still go through the vault write service.

```bash
studiolo note add --title "Phở bò" --body "..." [--collection "Ẩm thực"] [--tag a --tag b]
studiolo note list [--collection NAME] [--tag TAG] [--json]
studiolo note search "pho" [--json]
studiolo capture https://example.com/article
studiolo approvals list|approve|reject
```

`--body -` reads the body from stdin; `--json` prints machine-readable output.
