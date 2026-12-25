# Code standards

Full text behind the summary in [AGENTS.md](../AGENTS.md). If the two disagree, fix both in the same change. An Accepted ADR beats both.

## Principles

- YAGNI, then KISS, then DRY. No abstraction before the second real use.
- Real behavior only: no fake data or mocks in shipped code. Test doubles live in tests.
- The dependency direction is enforced by a tool (import-linter), not by review.

## Dependency direction

```
cli → api | mcp → modules → agents → kernel → storage → contracts
```

- A layer imports only from layers below it. `|` marks siblings that never import each other (`api` and `mcp`).
- `modules/*` never import each other. Cross-module workflows live in application services.
- `contracts` imports nothing else from `studiolo`.
- `cli` is the composition root: it may build the API app, so it sits above `api` and `mcp`.
- `agents` read the registry in `kernel`; `kernel` (registry and approval gate) persists through `storage`.
- Enforced by `[tool.importlinter]` in `backend/pyproject.toml` and by `backend/tests/test_architecture.py`. A test fails when a package under `modules/` is missing from the independence contract.

## Python (backend)

| Area | Rule |
|---|---|
| Version | 3.12, managed by uv. Pin via `requires-python` |
| Format, lint | `ruff format`, `ruff check` (rules: E F W I B UP SIM N RUF PT C4 D) |
| Types | `pyright` strict on `src/`. No `Any` or `# type: ignore` without a one-line reason |
| Files | `snake_case.py`; one responsibility per module; over 300 lines is a smell |
| Docstrings | Every module, class and public function has one line saying what it is for |
| Models | Pydantic at every boundary (HTTP, files, agent I/O). Shared shapes live in `contracts` |
| Errors | Raise a typed `AppError` subclass carrying a stable `code`; never raise bare strings or leak tracebacks to clients |
| Async | Every awaited call has explicit error handling; no fire-and-forget tasks without a supervisor |
| Network | Servers bind `127.0.0.1` only |

## TypeScript (frontend)

| Area | Rule |
|---|---|
| Format, lint | `biome check` from the repo root (`pnpm lint`; one root `biome.json` covers `frontend/` and `scripts/`). Recommended rules plus `noExplicitAny`, `noUnusedImports`, `noUnusedVariables`, `useExhaustiveDependencies` as errors. No blanket ignores; only the generated client and build output are excluded |
| Types | `tsc --strict` plus `noUncheckedIndexedAccess`. No `any` without a comment |
| Files | `kebab-case.ts(x)`; components export PascalCase names; tests sit beside the code as `*.test.tsx` |
| Layout | `app/` shell and routing, `features/<module>/` one folder per module, `ui/` tokens and shared primitives, `api/` the client seam |
| API access | Only through the generated client. Import from `src/api/client.ts`, never from `src/api/generated/` directly |
| Errors | Typed results from the generated client; the UI shows an explicit failed state, never a silent blank |
| Styling | Only tokens from `src/ui/tokens.css`, with the four `[data-theme]` token sets (`oli`, `nga`, `la`, `bang`; `color-scheme: dark` on `bang`); no hard-coded colors in feature code |

## The API contract

1. Pydantic models define the shapes. Routes return typed models and set an `operation_id`.
2. `pnpm export-openapi` writes `backend/openapi.json` and regenerates `frontend/src/api/generated/` with `@hey-api/openapi-ts`. Both are committed.
3. `pnpm check:openapi-drift` and CI fail when a fresh generation differs from what is committed.
4. Never edit generated files by hand.

## Errors

- Backend: `AppError(code, message)` subclasses mapped to HTTP problem responses by one handler. Codes are stable strings clients may switch on.
- Frontend: the generated client returns typed results; map error codes to user-facing messages in one place.
- Validate external input at the boundary (HTTP bodies, files in the vault, model output) and trust it inside.

## Tests

| Kind | Tool | Scope |
|---|---|---|
| Unit | pytest, vitest | One per action and per pure function: happy path plus key failures |
| Contract | pytest | One per surface (HTTP, MCP, CLI) against the Action Registry |
| Architecture | import-linter via pytest | Layers and module independence |
| E2E | Playwright | Real backend and a production build; core flows only |

- Coverage: backend fails under 80% (`--cov-fail-under` in `pyproject.toml`). Raise it as real code lands.
- Streaming code needs a test proving the first frame arrives before the model finishes.
- Do not weaken or skip a test to make a check pass.

## Commits

Conventional commits: `type(scope): subject`, imperative, no trailing period, header at most 100 characters.

Types: `feat fix docs style refactor perf test build ci chore revert`.

No AI attribution trailers. Never commit secrets, `.env` files, keys or `*.db` files.

## Hooks (lefthook)

| Hook | Runs |
|---|---|
| pre-commit | `ruff format` and `ruff check` on staged Python; `biome check` on staged frontend and scripts files; `gitleaks` on staged changes |
| commit-msg | `commitlint` (conventional commits) |
| pre-push | `gitleaks` on commits not yet on any remote; `pyright`, `pytest`, tool finder (`evals/tool_check.py check`), `tsc --noEmit`, `vitest run`, `check-release-notes.mjs` |

Hooks install on `pnpm install`. They need `gitleaks` installed; the secret scan fails with an install hint when it is missing. Never bypass them with `--no-verify`.

## CI (`.github/workflows/`)

| Workflow | Jobs |
|---|---|
| `ci.yml` | backend (ruff, pyright, import-linter, pytest + coverage), tool finder (95% or more), frontend (biome, release notes, tsc, vitest, build), openapi drift, e2e (Playwright), design (`impeccable detect`), website (`site/` type check, build and internal links), and `ci-ok`, an aggregate that fails if any other job failed or was cancelled |
| `clear-status.yml` | Removes `status:` labels when an issue closes |
| `codeql.yml` | CodeQL for Python and JavaScript/TypeScript |
| `dependency-review.yml` | Dependency review on pull requests |
| `desktop.yml` | Build-only Windows installer (`windows installer`): smoke-helper, Rust and manifest tests, build and smoke |
| `pages.yml` | Builds `site/` and deploys it to GitHub Pages, on manual dispatch only |
| `release.yml` | Builds, smoke-tests and drafts the release with installer, SHA-256, signature and `latest.json` on `v*` tags or manual dispatch |
| `secret-scan.yml` | gitleaks binary over the full git history |
| `status-signal.yml` | Accepts trusted pull request and review events and signals `status.yml` |
| `status.yml` | Publishes milestone status through the harness tracker on issue, milestone, schedule and signal events |

`pnpm check` runs the same gates locally, except the website build. Actions are pinned to a major version tag; Dependabot (`.github/dependabot.yml`) bumps actions, npm and uv weekly. `impeccable` is a pinned root dev dependency, run through `pnpm design-check`.

## Branches and required checks

`main` is protected: required checks, squash merge. Work on short-lived branches.

Required status checks (exact names, as GitHub shows them):

| Check | Source |
|---|---|
| `ci-ok` | `ci.yml`, covers all CI jobs so the matrix names never need listing |
| `analyze (python)` | `codeql.yml` |
| `analyze (javascript-typescript)` | `codeql.yml` |
| `gitleaks` | `secret-scan.yml` |

`dependency-review` runs on pull requests only; add it as required once the repo has the dependency graph enabled.
