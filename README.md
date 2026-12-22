# Studiolo

## What it is

A local-first private study. It joins three things that are usually scattered:

- a **Library** of what you learned (Markdown notes in a vault);
- a **Board** of what you must do;
- **agents** (Chat, Agents, Skills, Automations) that help with both.

Every capability is a typed action in one Action Registry. The web UI, the built-in agents, the MCP server and the CLI all call that same registry. Everything runs on your machine and binds to `127.0.0.1` only.

> Status: repo foundation. The skeleton builds, tests and runs; product features arrive phase by phase (see `plans/`).

## Install

Requirements: [uv](https://docs.astral.sh/uv/), Node 22+, [pnpm](https://pnpm.io/), [gitleaks](https://github.com/gitleaks/gitleaks#installing) (the git hooks scan for secrets). No Docker.

```bash
pnpm install                 # JS deps + installs git hooks (lefthook)
uv sync --directory backend  # Python 3.12 env + deps
pnpm dev                     # API on 127.0.0.1:8000, UI on 127.0.0.1:5173
```

## Run

| Command | What it does |
|---|---|
| `pnpm dev` | Run backend and frontend together |
| `pnpm check` | Every gate CI runs: ruff, pyright, import-linter, pytest + coverage, biome, tsc, vitest, build, OpenAPI drift |
| `pnpm lint` | Biome over `frontend/` and `scripts/` |
| `pnpm e2e` | Playwright smoke test against the real backend and a production build |
| `pnpm export-openapi` | Regenerate `backend/openapi.json` and the TypeScript client |
| `pnpm check:openapi-drift` | Fail if the committed contract differs from the API |
| `uv run --directory backend studiolo serve` | Run only the API |

## Test

Run `pnpm check` for the complete local check suite and `pnpm e2e` for Playwright journeys.

First e2e run needs the browser: `pnpm --dir frontend exec playwright install chromium`.

## Use Studiolo from a coding agent

Any coding agent that speaks MCP or can run a command can use Studiolo. The installed app is not on
your PATH, so **Settings > Connect an agent** shows each client's ready-to-copy block with the full
path of your executable and, when needed, `STUDIOLO_HOME`. Claude Code, Codex and OpenCode were
tested; the other client blocks come from each client's documentation and were not tested here.
Agents that only run commands use `studiolo agent tools` and `studiolo agent call`, which expose the
same tools as the MCP server. Agents can search and read notes; any write waits for your approval
in Studiolo (or `studiolo approvals approve <id>`). Per-client setup and the CLI limit are in
[docs/mcp.md](docs/mcp.md).

## Layout

```
backend/    Python 3.12 (uv): src/studiolo/{contracts,kernel,storage,agents,api,mcp,cli,modules/*}
frontend/   React 19 + TypeScript (pnpm): src/{app,features,ui,api}
scripts/    cross-platform repo scripts (Node)
docs/       ADRs, system architecture, code standards
plans/      versioned plans
concept/    design concepts (not shipped)
```

## Contributing

Read [AGENTS.md](AGENTS.md) first: it holds the decisions, the dependency rules and the code standards. Details: [docs/code-standards.md](docs/code-standards.md), [docs/system-architecture.md](docs/system-architecture.md). Commits follow conventional commits.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

Phu Nguyen — HCMC, VN
