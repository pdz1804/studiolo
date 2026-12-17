# Test map

CI runs the backend and frontend suites on Ubuntu and Windows, with browser journeys on Ubuntu. The commands below match the commands in CI exactly.

| Area | Command | Runs from | CI job |
|---|---|---|---|
| Backend unit and integration | `uv run pytest` | `backend/` | `backend` |
| Backend format and lint | `uv run ruff format --check .` and `uv run ruff check .` | `backend/` | `backend` |
| Backend types and architecture | `uv run pyright` and `uv run lint-imports` | `backend/` | `backend` |
| Frontend unit | `pnpm --dir frontend test` | repository root | `frontend` |
| Frontend lint and types | `pnpm lint` and `pnpm --dir frontend typecheck` | repository root | `frontend` |
| Contract | `pnpm check:openapi-drift` | repository root | `contract` |
| Tool finder evaluation | `uv run --directory backend python evals/tool_check.py check` | repository root | `tools` |
| End to end | `pnpm e2e` | repository root | `e2e` |
| UI design checks | `pnpm design-check` | repository root | `design` |

The Playwright suite in `frontend/e2e/` covers chat, Library, Board, capture, skills, automations, authentication, and responsive layouts.
