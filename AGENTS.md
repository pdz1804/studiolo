# AGENTS.md — how to work in the Studiolo repo

This is the contract for every contributor, human or coding agent (Claude Code, Codex, Cursor and others). `CLAUDE.md` points here. If this file conflicts with your habits, this file wins. If it conflicts with an Accepted ADR, the ADR wins, and you must fix this file in the same PR.

## What Studiolo is

Studiolo is a local-first private study. It joins three things that are usually scattered:
- a **Library** of what you learned;
- a **Board** of what you must do;
- **agents** (Chat, Agents, Skills, Automations) that help with both.

Every capability is a typed **action** in one **Action Registry**. The web UI, the built-in agents, the MCP server and the CLI all call that same registry. Product truth lives in `PRODUCT.md`, the visual system in `DESIGN.md`, and every decision in `docs/adr/`.

## Status

The app is implemented end to end: the Python backend (Library, Board, Capture, Chat, Skills, Automations, Settings), the React UI, the CLI, the MCP server, and the Windows desktop app (Tauri 2 around a PyInstaller sidecar). The current release is v0.11.0; release notes live in `docs/releases/` and phases in `plans/` (run `/plans-kanban` to see the board).

## Decisions (read before changing anything structural)

| ADR | Decision | Status |
|---|---|---|
| [0001](docs/adr/0001-local-web-first.md) | Local web app first, desktop shell later | Accepted |
| [0002](docs/adr/0002-python-core-react-ui.md) | Python core (FastAPI) and a React/TypeScript UI, with an OpenAPI contract | Accepted (owner confirmed 2026-12-02) |
| [0003](docs/adr/0003-pydantic-ai-runtime-real-streaming.md) | pydantic-ai and its harness; **real SSE streaming only** | Accepted (owner confirmed 2026-12-02) |
| [0004](docs/adr/0004-vault-plus-sqlite-one-write-service.md) | A Markdown vault for notes, SQLite for everything else, one write service | Accepted |
| [0005](docs/adr/0005-one-action-registry.md) | One Action Registry, with explicit exposure per surface | Accepted |
| [0006](docs/adr/0006-agents-and-skills-system-and-yours.md) | Agents as YAML Agent Specs and skills as SKILL.md, in two tiers (System and Yours), invoked with `@` and `/` | Accepted |
| [0007](docs/adr/0007-security-taint-and-approval.md) | Loopback only, scoped tokens, taint tracking, an approval gate | Accepted |
| [0008](docs/adr/0008-embedding-versioning.md) | Every vector records its model, dimension and normalization | Accepted |
| [0009](docs/adr/0009-mit-license.md) | MIT from the first public commit, plus a third-party notices file | Accepted |
| [0010](docs/adr/0010-desktop-shell.md) | Desktop shell: Tauri 2 around a pinned PyInstaller sidecar | Accepted |
| [0011](docs/adr/0011-tick-driven-automation-scheduler.md) | A tick-driven in-process scheduler for automations, on an injected clock | Accepted |
| [0012](docs/adr/0012-tools-found-by-meaning.md) | Tools are found by meaning on every message, with a small local model, and a 95% test guards it | Accepted |
| [0013](docs/adr/0013-automatic-memory-approval.md) | Automatic memory may save immediately in an untainted chat that has never had files (supersedes ADR 0007 for `memory.propose` only) | Proposed by Codex |

To add a decision, copy `docs/adr/0000-template.md` to the next number. Never edit an Accepted ADR to reverse it; write a new one that supersedes it.

An ADR is a design decision the owner signs. The smaller calls an agent made on the owner's behalf go in `docs/decisions/log.md`, one row each, for the owner to read later.

## Layout

```
backend/    Python 3.12 (uv): src/studiolo/{contracts,storage,kernel,agents,modules/*,api,mcp,cli}
            and src/studiolo/system/ (agents/*.yaml, skills/<name>/SKILL.md, tools.yaml, tool index)
frontend/   React 19 + TS (pnpm): src/{app,features/<module>,ui,api}
desktop/    Tauri 2 Windows shell (Rust), installer hooks and build/smoke scripts
scripts/    cross-platform repo scripts (Node): dev, check, OpenAPI export and drift check, release notes
.github/    workflows (ci, clear-status, codeql, dependency-review, desktop, release, secret-scan, status,
            status-signal) and dependabot
docs/       adr/, architecture/, releases/, specs/, decisions/, mcp.md, desktop.md, system-architecture.md,
            code-standards.md, name-search.md
plans/      versioned plans; every phase file carries status frontmatter
site/       website and user guides (Astro Starlight), its own pnpm root and lockfile
concept/    design concepts (not shipped)
```

## Rules that are never negotiable

1. **Dependency direction:** `cli → api|mcp → modules → agents → kernel → storage → contracts` (`cli` is the composition root; `api` and `mcp` are independent siblings). Enforced by import-linter.
   - A module never imports another module.
   - Cross-module workflows live in application services.
2. **Every capability is an action**, with input and output schemas, a permission (`read|write|dangerous`), and its surfaces. Nothing is exposed to MCP or agents by default.
3. **Real streaming only.** Chat and run endpoints stream `run_stream_events()` through SSE.
   - Never call `run()` or `run_sync()` and then chunk the result.
   - Nothing on the path may buffer.
   - A test proves the first frame arrives before the model finishes.
4. **The model decides intent.** No regex or keyword routing of user intent. `@agent` and `/skill` only pick who or what starts.
   - The tool finder only narrows what the model reads, by meaning, never by keywords. The model can always look for more.
   - **A new agent tool or System skill** needs a guide in `backend/src/studiolo/system/tools.yaml`, at least five test questions in `backend/evals/tool_questions.json` written by someone who has not seen the guide, then `pnpm tools:index` and `pnpm tools:check` (95% or more, also in pre-push and CI).
   - A runtime-only chat tool that is not a registry action, grants no authority, is never hidden or ranked by the finder and is never given to automations (today only `ask_user`, offered only to chat agents that have tools) needs no guide or finder questions; `pnpm answers:check` still applies.
   - Before a release that touches agents, tools or instructions, run `pnpm answers:check`. It uses the real model and costs tokens.
5. **Writes go through the approval gate.** Writes influenced by untrusted web content always ask the user.
6. **Notes go to the vault only through the write service:**
   - a UUID in the frontmatter;
   - temp file, then atomic rename;
   - a transaction plus outbox.
7. **Agents bind to Model Profiles**, never to raw model ids.
8. **No secrets in the repo.** Keys live in the OS keychain.
9. **Every release has release notes.** The change that bumps the version also adds `docs/releases/v<version>.md` in the shape `docs/releases/README.md` gives, written for the people who use the app.
   - `pnpm check:release-notes` enforces it in `pnpm check`, pre-push, CI and the release workflow.
   - The file becomes the GitHub release text and the `notes` field of `latest.json`. The app updates silently at launch and does not show them yet, so the release page is where people read them.
10. **Test a release in the built app, not only in source.** Before tagging, build the sidecar and use a feature through it (`studiolo doctor` on the built sidecar must pass, and smoke must pass), because tests against the source tree cannot see files the build left out. After publishing, update an installed copy through the real updater and retest the main screens in it.

## Code standards (summary; full text in `docs/code-standards.md` from phase 3)

| Area | Python (backend) | TypeScript (frontend) |
|---|---|---|
| Format and lint | ruff | biome |
| Types | pyright strict | `tsc --strict` |
| Tests | pytest (unit per action, contract per surface) | vitest; Playwright for flows |
| Files | snake_case modules | kebab-case files |
| Errors | typed `AppError` with a code | typed result from the generated client |

- **Commits:** conventional commits. No AI attribution trailers.
- **Hooks:** (require `gitleaks`; the secret scan fails with an install hint when it is missing)
  - pre-commit runs format and lint on staged files and scans staged changes for secrets;
  - commit-msg checks the commit message format;
  - pre-push scans new commits for secrets and runs pyright, pytest, the tool finder check, tsc, vitest and the release notes check.
- **CI:**
  - lint and types;
  - tests with coverage;
  - tool finder check (95% or more);
  - build and e2e;
  - OpenAPI drift check;
  - release notes check;
  - CodeQL and secret scan;
  - dependency review;
  - `npx impeccable detect` on the UI.
- **Branch protection on `main`:** required checks, squash merge.

## Design

UI work follows `PRODUCT.md`, `DESIGN.md` (direction: Vở Ô Li Notebook, with four themes: Vở Ô Li, Giấy ngà, Xanh lá, and Bảng đen dark; reference build `concept/studiolo-app.html`) and the impeccable skill in `.claude/skills/impeccable`. The impeccable design hook runs after UI edits; act on its findings. Run `npx impeccable detect <path>` before calling UI work done.

## Plans and status

- Plans live in `plans/<yymmdd-hhmm-slug>/`:
  - `plan.md` (frontmatter: `status`, `priority`, …);
  - `phase-NN-*.md`, each with frontmatter `status: pending | in-progress | completed`.
- Update a phase's `status` in the same commit that finishes it.
- `/plans-kanban` renders these files as a board, so stale frontmatter means a wrong board.
- Release tasks live in `plans/vX.Y.Z/plan.md` (a task table; `status: ready | in-progress`) and are tracked as GitHub issues. The tool is [pdz-harness](https://github.com/pdz1804/pdz-harness): install with `npx -y github:pdz1804/pdz-harness install`, then `node ~/.pdz/harness/scripts/pdz.mjs track status --release vX.Y.Z` says what is ready and `track move <n> in-progress` marks a task before work starts. Without it, `gh issue list --milestone vX.Y.Z` shows the same tasks; before starting one, run `gh issue edit <n> --add-label status:in-progress`. The pull request says `Closes #<n>`.
- One `/cook` runs one phase. Report after each phase. The owner may authorize a self-paced loop over several phases; a "stop" always halts it.
