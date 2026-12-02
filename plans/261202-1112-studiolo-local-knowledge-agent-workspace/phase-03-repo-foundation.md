---
title: "Repo foundation"
status: completed
priority: P1
---

# Phase 03 — Repo foundation

Context: AGENTS.md (layout, rules, standards), ADR 0002/0003, prd.md §6.3 and §8, DESIGN.md.

## Requirements
- Two workspaces that build and test on Windows with no Docker: `backend/` (uv, Python 3.12) and `frontend/` (pnpm, Vite, React 19, TS strict).
- Empty but wired packages only. No features (risk: over-scaffolding).
- The dependency direction is enforced by a tool, not by review.
- Hooks and CI cover every dimension in AGENTS.md.

## Files
- Root: `package.json` (task scripts), `lefthook.yml`, `commitlint.config.mjs`, `LICENSE` (MIT), `README.md`, `.editorconfig`.
- `backend/`: `pyproject.toml` (ruff, pyright strict, pytest, coverage, import-linter), `src/studiolo/{kernel,storage,agents,api,mcp,cli,contracts,modules/{library,capture,board,chat,skills,automations}}`, app factory with `GET /api/health`, `tests/`.
- `frontend/`: Vite + React 19 + TanStack Router/Query, biome, vitest, Playwright config, `src/{app,features,ui,api}`, `src/ui/tokens.css` from DESIGN.md, generated API client (`@hey-api/openapi-ts`).
- `scripts/`: `export-openapi` and an OpenAPI drift check.
- `.github/workflows/`: `ci.yml` (backend lint/types/tests+coverage, frontend lint/types/tests/build, OpenAPI drift, e2e, `impeccable detect`), `codeql.yml`, `dependency-review.yml`, `secret-scan.yml` (gitleaks).
- `docs/code-standards.md`, `docs/system-architecture.md`.

## Steps
1. Scaffold backend with uv; import-linter contracts: layers `api|mcp|cli → modules → kernel|storage|agents → contracts`, and modules independent of each other.
2. Scaffold frontend; tokens from DESIGN.md; a shell that calls `/api/health` through the generated client.
3. Hooks with lefthook: pre-commit (ruff format/check + biome on staged), commit-msg (commitlint), pre-push (pyright, pytest, tsc, vitest).
4. CI workflows that mirror the hooks plus build, e2e, OpenAPI drift, CodeQL, gitleaks and dependency review.
5. Docs: code standards and system architecture (with a diagram rendered and checked in light).

## Validation
- Every hook and CI command passes locally: `pnpm check` (runs all of them).
- import-linter fails on a deliberate module→module import (checked once, then reverted).
- **Owner OK needed:** create the GitHub repo, push, and turn on branch protection with required checks (verified with `gh api`). Not done without the owner.

## Result (2026-12-02 16:50)

- Built: backend (uv, Python 3.12, FastAPI, typer CLI), frontend (Vite, React 19, TanStack, notebook tokens, generated client), lefthook hooks, commitlint, 4 workflows plus dependabot, MIT, code standards and architecture docs.
- Layers (enforced by import-linter): `cli → api|mcp → modules → agents → kernel → storage → contracts`; modules never import each other.
- Gates: `pnpm check` exit 0 (re-run by the controller), `pnpm e2e` 2/2, `pnpm design-check` 0 anti-patterns. Code review: 0 critical; 3 high and 7 medium findings fixed (see `reports/`).
- **Owner OK still needed:** GitHub repo + push + branch protection (required checks: `ci-ok`, `analyze (python)`, `analyze (javascript-typescript)`, `gitleaks`). The workflows have not run on GitHub yet.
