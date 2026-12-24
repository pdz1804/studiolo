# Test map

CI runs the backend and frontend suites on Ubuntu and Windows, with browser journeys on Ubuntu. The commands below match the commands in CI exactly.

| Area | Command | Runs from | CI job (`.github/workflows/ci.yml`) |
|---|---|---|---|
| Backend unit and integration | `uv run pytest` | `backend/` | `backend (ubuntu-latest)` / `backend (windows-latest)` |
| Backend format and lint | `uv run ruff format --check .` and `uv run ruff check .` | `backend/` | `backend (ubuntu-latest)` / `backend (windows-latest)` |
| Backend types and architecture | `uv run pyright` and `uv run lint-imports` | `backend/` | `backend (ubuntu-latest)` / `backend (windows-latest)` |
| Tool finder evaluation | `uv run --directory backend python evals/tool_check.py check` | repository root | `tool finder (95% or more)` |
| Frontend unit | `pnpm --dir frontend test` | repository root | `frontend (ubuntu-latest)` / `frontend (windows-latest)` |
| Frontend lint and types | `pnpm lint` and `pnpm --dir frontend typecheck` | repository root | `frontend (ubuntu-latest)` / `frontend (windows-latest)` |
| Frontend build | `pnpm --dir frontend build` | repository root | `frontend (ubuntu-latest)` / `frontend (windows-latest)` |
| Release notes | `pnpm check:release-notes` | repository root | `frontend (ubuntu-latest)` / `frontend (windows-latest)` |
| Contract | `pnpm check:openapi-drift` | repository root | `openapi drift` |
| End to end | `pnpm e2e` | repository root | `e2e (playwright)` |
| UI design checks | `pnpm design-check` | repository root | `design (impeccable detect)` |

`ci-ok` is the single aggregate required check: it fails if any job above failed or was cancelled. The Playwright suite in `frontend/e2e/` covers first-run, chat (agents, approvals, attachments, queue, cost), Library, Board, capture (including drafts and failed captures), skills and automations, import, memory, themes and appearance, coding agents and browser, approvals, usage and budget, cookie auth, responsive layouts and window fit.
