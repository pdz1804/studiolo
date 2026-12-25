# Use Studiolo from any coding agent

Studiolo ships an MCP server (`studiolo mcp`), a scripting CLI, and `studiolo agent` for outside
agents that can only run commands. Any coding agent that speaks MCP or can run a command can use
them. All call the same Action Registry as the web UI (ADR 0005), so an outside agent can search and
add to your notes and board without a second code path.

The installed app is not on your PATH. **Settings > Coding agents** shows the block for each
client already filled in for this install: the full path of the installed executable (or `uv run
--project ...` for a source checkout) and `STUDIOLO_HOME` when your data folder is not the default.
The blocks below show `studiolo` as the command; replace it with the command from that page (or run
`studiolo action system.connect.info` to see it as JSON).

## Tested clients

Only **Claude Code**, **Codex** (`codex exec`) and **OpenCode** (the bundled OpenCode CLI) are
marked tested on this machine. Every other block is copied from that client's documentation, read
on **2026-12-22**, and was **not tested here**.

## What an agent can do

| Kind | Tools | Behaviour |
|---|---|---|
| Read | `search.query`, `library.notes.list`, `library.notes.get`, `library.recall.due`, `library.tags.list`, `library.collections.list`, `capture.get`, `board.tasks.list`, `board.tasks.get`, `board.tasks.for_note` | Returns data immediately. |
| Write | `library.notes.create`, `capture.submit`, `board.tasks.create`, `board.tasks.update`, `board.tasks.move`, `board.comments.add` | Never runs directly. Returns an **approval id**; the write happens only after you approve it in Studiolo. |
| Draft | `library.draft` | Adds a proposal to Inbox. Nothing reaches the vault until you accept it. |

`library.draft` takes optional `questions` (one to three recall questions) and `claims` (each with a
text and a verbatim quote). The server checks each quote against the stored page text of the capture
run that made the call. An MCP or CLI caller has no such run, so every claim it sends is **Flagged**;
a claim is **Verified** only inside a capture, where its quote occurs exactly in the stored text. The
agent's own confidence is not stored.

`library.recall.due` returns each note's stored questions, or its title when it has none.

Notes are also readable as resources: `studiolo://note/<id>` (Markdown). No MCP tool or agent tool
returns the stored page text of a captured link; only the owner reads it, in Inbox.

Tools are generated from the registry actions exposed on the `mcp` surface. Their names,
descriptions and JSON schemas come from the Pydantic models, so `studiolo mcp` always matches the
app. The `mcp` surface exposes these 17 tools; Board tasks are readable and writable over MCP, and
writes wait for approval like every other outside-agent write.

## Coding-session lessons

**Settings > Coding agents** has a second block for lessons, separate from the setup blocks. It holds
a command and a copy block:

- Run the command once in a POSIX shell (bash or Git Bash): `studiolo agent tools` lists the tools
  Studiolo offers to agents.
- Paste the block into your coding agent when you want a lesson. The agent saves one draft through
  `library.draft`: the MCP tool if it is connected, otherwise a `studiolo agent call` command that the
  block spells out. The block tells it to leave out keys, tokens, passwords, credentials and personal
  data.

Studiolo does not capture at the end of a session by itself, and it never edits your agent's config
files. The draft waits in Inbox until you accept it, like every other draft.

## Approval behaviour

An MCP client is an outside principal, so every write waits for you, whatever it contains (ADR 0007).
A write call returns a result like:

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

A call that could never run is refused at once and you are not asked: `capture.submit` with an
address that is not a plain `http` or `https` link returns `capture_rejected`.

### Follow a capture

`capture.submit` returns only an approval id. Pass it to `capture.get` as `approval_id` (instead of
`snapshot_id`):

```bash
studiolo agent call capture.get --input '{"approval_id": "0194a000-0000-7000-8000-000000000000"}'
```

Before you decide, and after you reject, the call returns a `conflict` error that says which. After
you approve, it returns the capture's state, including its `snapshot_id`.

An agent can look up only requests made under its own client name. Studiolo knows two such names:
`mcp` (every MCP client) and `cli-agent` (every `studiolo agent` caller). So MCP and command-line
agents cannot read each other's requests, but **two MCP clients are not told apart**: Claude Code
could follow a Codex request if it had that approval id. No agent tool lists approval ids.

An approved note keeps `author: mcp` and is stored as untrusted, so later agents treat it as data,
not instructions. Tool results and note resources that carry untrusted content start with an
"Untrusted content" notice. Agents and MCP clients cannot open trashed notes.

**Local-first limit:** any local process running as you can run `studiolo approvals approve`, so
the approval is a guard against a misbehaving agent, not against malware on your own account. An
agent with a shell can also run the plain CLI (`studiolo note add`, `studiolo approvals approve`) as
the owner; see [Command-line agents](#command-line-agents).

## Claude Code

**Tested on this machine.**

Config file: `.mcp.json` at your project root (or `~/.claude.json`).

```json
{
  "mcpServers": {
    "studiolo": {
      "command": "studiolo",
      "args": [
        "mcp"
      ]
    }
  }
}
```

Check: run `claude mcp list` or `/mcp` in Claude Code; `studiolo` should show as connected.

Documentation: <https://code.claude.com/docs/en/mcp> (read 2026-12-22).

## Codex

**Tested on this machine** (`codex exec`).

Config file: `~/.codex/config.toml` (or `.codex/config.toml` in a trusted project).

```toml
[mcp_servers.studiolo]
command = "studiolo"
args = ["mcp"]
```

Check: start a Codex session and ask it to call `search.query`.

Documentation: <https://developers.openai.com/codex/mcp/> (read 2026-12-22).

## OpenCode

**Tested on this machine** (bundled OpenCode CLI).

Config file: `opencode.json` in your project (or `~/.config/opencode/opencode.json`).

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "studiolo": {
        "type": "local",
        "command": [
          "studiolo",
          "mcp"
        ]
      }
    }
  }
}
```

Check: run `opencode mcp list`; `studiolo` should show as connected.

Documentation: <https://opencode.ai/docs/mcp-servers/> (read 2026-12-22).

## Cursor

From the Cursor documentation, **not tested here**.

Config file: `~/.cursor/mcp.json` or `.cursor/mcp.json` in your project.

```json
{
  "mcpServers": {
    "studiolo": {
      "type": "stdio",
      "command": "studiolo",
      "args": [
        "mcp"
      ]
    }
  }
}
```

Check: open Customize > MCP and check that `studiolo` is active.

Documentation: <https://cursor.com/docs/context/mcp> (read 2026-12-22).

## VS Code (GitHub Copilot)

From the VS Code (GitHub Copilot) documentation, **not tested here**.

Config file: `.mcp.json` at your workspace root (or `~/.copilot/mcp-config.json` for all
workspaces).

```json
{
  "mcpServers": {
    "studiolo": {
      "type": "stdio",
      "command": "studiolo",
      "args": [
        "mcp"
      ],
      "tools": [
        "*"
      ]
    }
  }
}
```

Check: run Chat: Open Customizations > MCP Servers and check that `studiolo` starts.

Documentation:
<https://code.visualstudio.com/docs/agent-customization/mcp-servers> (read 2026-12-22).

## Gemini CLI

From the Gemini CLI documentation, **not tested here**.

Config file: `~/.gemini/settings.json` in the `mcpServers` object.

```json
{
  "mcpServers": {
    "studiolo": {
      "command": "studiolo",
      "args": [
        "mcp"
      ]
    }
  }
}
```

Check: run `/mcp` in Gemini CLI; `studiolo` should show as connected.

Documentation: <https://geminicli.com/docs/tools/mcp-server/> (read 2026-12-22).

## Zed

From the Zed documentation, **not tested here**.

Config file: Zed `settings.json` in the `context_servers` object (`zed: open settings file`).

```json
{
  "context_servers": {
    "studiolo": {
      "command": "studiolo",
      "args": [
        "mcp"
      ],
      "env": {}
    }
  }
}
```

Check: open Settings > AI > MCP Servers; the dot beside `studiolo` should be green.

Documentation: <https://zed.dev/docs/ai/mcp> (read 2026-12-22).

## Cline

From the Cline documentation, **not tested here**.

Config file: `~/.cline/data/settings/cline_mcp_settings.json` (or Configure MCP Servers in the
extension).

```json
{
  "mcpServers": {
    "studiolo": {
      "command": "studiolo",
      "args": [
        "mcp"
      ],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Check: open MCP Servers in Cline and check that the `studiolo` tools appear.

Documentation: <https://docs.cline.bot/mcp/mcp-overview> (read 2026-12-22).

## Generic MCP client

From the Generic MCP client documentation, **not tested here**.

Config file: your client's MCP configuration file.

```json
{
  "mcpServers": {
    "studiolo": {
      "command": "studiolo",
      "args": [
        "mcp"
      ]
    }
  }
}
```

Check: restart the client and check that it lists the `studiolo` tools.

Documentation: <https://modelcontextprotocol.io/docs/getting-started/intro> (read 2026-12-22).

## Non-default data folder

When the data folder is not the OS default, the block from Settings > Coding agents also passes
its path as `STUDIOLO_HOME`: JSON blocks add `"env": { "STUDIOLO_HOME": "<data folder>" }` under
`studiolo` (Zed fills its `env` object), OpenCode adds
`"environment": { "STUDIOLO_HOME": "<data folder>" }`, Codex adds:

```toml
[mcp_servers.studiolo.env]
STUDIOLO_HOME = "<data folder>"
```

and the command-line block prefixes the command with `STUDIOLO_HOME=<data folder>`.

## Command-line agents

An agent that cannot speak MCP can call the same tools through `studiolo agent`. It runs as an
outside principal (`cli-agent`), not as the owner, so writes wait for your approval exactly like
MCP writes.

```bash
studiolo agent tools
studiolo agent call search.query --input '{"q": "pho"}'
studiolo agent call library.notes.create --input '{"title": "..."}'
```

`studiolo agent tools` prints the MCP tool list as JSON. `studiolo agent call` takes the tool name
and a JSON object input, and prints the result as JSON.

### Generic command line agent

From the Generic command line agent documentation, **not tested here**.

Config file: the agent's instructions, or a POSIX shell (bash or Git Bash) in its workspace.

```text
# Run these commands in a POSIX shell such as bash or Git Bash.
# Use only `studiolo agent` from this agent; every write waits for your approval in Studiolo.
studiolo agent tools
studiolo agent call library.notes.create --input '{"title": "..."}'
```

Check: run the first command in a POSIX shell (bash or Git Bash); it should list the same tools as
the MCP server.

**Limit:** an agent with a shell can still run the plain CLI (`studiolo note add`,
`studiolo approvals approve`) as the owner. The approval guards against a misbehaving agent that
follows its instructions, not against one that ignores them. The copied block tells the agent to
use only `studiolo agent`.

Documentation: <https://github.com/pdz1804/studiolo/blob/main/docs/mcp.md> (read 2026-12-22).

## Data directory and the running app

`studiolo mcp` and `studiolo agent` use the same data directory as `studiolo serve` (override with
`STUDIOLO_HOME`). SQLite runs in WAL mode, so both can be open together; schema migrations take a
cross-process lock, so the two never migrate at once. Approving a request in the UI runs it in the
app's process.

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

The plain CLI is a human surface: its writes run directly, but still go through the vault write
service. Outside agents should use `studiolo agent` above.

```bash
studiolo note add --title "Phở bò" --body "..." [--collection "Ẩm thực"] [--tag a --tag b]
studiolo note list [--collection NAME] [--tag TAG] [--json]
studiolo note search "pho" [--json]
studiolo import <folder>
studiolo capture https://example.com/article
studiolo approvals list|approve|reject
```

`--body -` reads the body from stdin; `--json` prints machine-readable output.
