# Security

Studiolo runs locally and binds its API to `127.0.0.1` only. This page describes the protections that
exist today and what they do not cover.

## Local API

- **Loopback only.** The server never listens on another interface.
- **Host and origin checks.** Requests with an unknown `Host` are refused (DNS-rebinding defence),
  and browser requests must come from the app's own origin. A cookie-authenticated request that
  changes state must also carry an allowed `Origin`.
- **Per-launch token.** Every API route except `/api/health` needs the per-launch token: a bearer
  header, or an HttpOnly, SameSite=Strict cookie (`Path=/api`) when `studiolo serve` serves the UI.
- **MCP Streamable HTTP** is opt-in (`studiolo mcp --http`). It binds to `127.0.0.1`, requires a
  bearer token printed on startup and written user-only to `mcp-<port>.token` in the data folder
  (removed on exit), and rejects any other `Origin` or `Host`. Plain `studiolo mcp` speaks stdio to
  one local client.

## Outside agents and approvals

- The built-in agents, MCP clients, `studiolo agent` and automations call the same Action Registry,
  but MCP and `studiolo agent` run as an outside principal (`cli-agent`). Every gated write they
  request is stored as a pending approval and does not run until you approve it in Studiolo (or
  with `studiolo approvals approve`). Approving runs the held call exactly once; rejecting runs
  nothing. The one ungated agent write, `library.draft`, only adds a draft to Inbox;
  nothing reaches the vault until you accept it.
- Agents cannot approve their own requests: `approvals.*` and `vault.reindex` are not exposed on MCP
  or to agents.
- Writes influenced by untrusted content always ask, and once a run touches untrusted content its
  later calls carry the taint flag and dangerous actions are hidden and refused (ADR 0007).
- `memory.propose` is the one exception with conditions: when you turn off **Ask before
  remembering**, it may save in an untainted chat run whose thread has never had an attachment.
  Tainted runs, chats with attachment history and all other agent runs still wait for approval; the
  default is to ask (ADR 0013, proposed).
- Outside-agent notes that you approve keep `author: mcp` and are stored as untrusted, so later
  agents treat their text as data, not instructions. Tool results and note resources carrying
  untrusted content start with an "Untrusted content" notice.

## Capturing pages

- `capture.submit` accepts only `http` and `https` URLs up to 2,000 characters.
- The fetcher validates every hop, resolves each host once and connects to that exact public
  address, refuses non-public addresses (no loopback, private or link-local ranges), follows at most
  five redirects, caps the body at 5 MiB and stops after 30 seconds. Page text is treated as
  untrusted data by the Distiller.
- The `studiolo://capture?url=` link accepts only plain `http`/`https` addresses up to 2,000
  characters and only prefills the capture field; nothing is saved until you press Capture.

## Secrets and data at rest

- Provider API keys live only in the OS keychain. They are never written to the database, events,
  logs or API output, and never committed to the repo (gitleaks runs in hooks and CI).
- Notes are plain Markdown in the vault, and the rest is in SQLite in the data folder
  (`STUDIOLO_HOME` or the OS user data folder). They are not encrypted at rest; protect your OS
  account and disk.

## Local-first limits

- Any local process running as you can call the CLI and approve requests. The approval gate guards
  against a misbehaving agent that follows its instructions, not against malware running as your
  user. An agent with a shell can also run the plain CLI as the owner; see
  [docs/mcp.md](docs/mcp.md#command-line-agents).
- Chat and capture make network requests by design: capture fetches the page you give it, chat talks
  to the provider of the Model Profile you choose (or a local Ollama server), and the desktop app
  checks GitHub for updates. Keyword search and the tool finder work locally.

## Reporting a security problem

Please report it privately: on GitHub, open the **Security** tab and choose
[Report a vulnerability](https://github.com/pdz1804/studiolo/security/advisories/new). Do not open a
public issue. Include the affected version, and no real personal data.
