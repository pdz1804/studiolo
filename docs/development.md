# Development

Read [AGENTS.md](../AGENTS.md) first.

## Run from source

Requirements: [uv](https://docs.astral.sh/uv/), Node 22+, [pnpm](https://pnpm.io/), [gitleaks](https://github.com/gitleaks/gitleaks#installing) (the git hooks scan for secrets). No Docker.

```bash
pnpm install                 # JS deps (includes the frontend workspace) + installs git hooks (lefthook)
uv sync --directory backend  # Python 3.12 env + deps
pnpm dev                     # API on 127.0.0.1:8000, UI on 127.0.0.1:5173
```

`pnpm dev` keeps its data in the git-ignored `.studiolo-dev/` folder unless `STUDIOLO_HOME` is set. Building the Windows desktop app also needs the Rust 1.92 toolchain and MSVC build tools; see [docs/desktop.md](desktop.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Run backend and frontend together |
| `pnpm check` | Every gate CI runs: ruff format/check, pyright, import-linter, pytest + coverage, tool finder (95%), biome, tsc, vitest, build, OpenAPI drift, release notes (not the website build in `site/`) |
| `pnpm lint` | Biome over the repository |
| `pnpm e2e` | Playwright journeys against the real backend and a production build |
| `pnpm design-check` | `impeccable detect` on the UI |
| `pnpm export-openapi` | Regenerate `backend/openapi.json` and the TypeScript client |
| `pnpm check:openapi-drift` | Fail if the committed contract differs from the API |
| `pnpm tools:index` | Rebuild the tool-finder index after changing agent tools or system skills |
| `pnpm tools:check` | Check the tool finder's 95% question set |
| `pnpm answers:check` | Check answers from the real model (uses tokens; run before a release that touches agents, tools or instructions) |
| `pnpm check:release-notes` | Fail if the current version has no `docs/releases/v<version>.md` |
| `pnpm desktop:build` | Build the Windows sidecar and NSIS installer |
| `pnpm desktop:dev` | Run the desktop shell against the built sidecar |

The `studiolo` CLI (`uv run --directory backend studiolo ...`, or the bundled server in the installed
app) has: `serve`, `doctor`, `backup`, `reindex [--force]`, `action <name> [json]`,
`capture <url>`, `set-key <provider>`, `mcp [--http --port 8765]`, `agent tools|call`,
`approvals list|approve|reject`, `note add|list|search`, `import <folder>` and `export-openapi`.
Run `studiolo --help` for options; `serve` takes `--port`, `--desktop` and `--model-download`.

## Test

Run `pnpm check` for the complete local check suite and `pnpm e2e` for Playwright journeys.

First e2e run needs the browser: `pnpm --dir frontend exec playwright install chromium`.

## Layout

```
backend/    Python 3.12 (uv): src/studiolo/{contracts,storage,kernel,agents,modules/*,api,mcp,cli}
            and src/studiolo/system/ (system agents, skills, tools.yaml, tool index)
frontend/   React 19 + TypeScript (pnpm): src/{app,features,ui,api}
desktop/    Tauri 2 Windows shell (Rust), installer hooks and build/smoke scripts
scripts/    cross-platform repo scripts (Node): dev, check, OpenAPI export/drift, release notes
.github/    workflows (ci, clear-status, codeql, dependency-review, desktop, release, secret-scan, status,
            status-signal) and dependabot
site/       website and user guides (Astro Starlight), see site/README.md
docs/       ADRs, architecture, decisions, MCP, desktop, releases, specs, code standards, name search
plans/      versioned plans
concept/    design concepts (not shipped)
```

## Contributing

Read [AGENTS.md](../AGENTS.md) first: it holds the decisions, the dependency rules and the code standards. Details: [docs/code-standards.md](code-standards.md), [docs/system-architecture.md](system-architecture.md), [docs/architecture/overview.md](architecture/overview.md). Commits follow conventional commits.
