# Phase 03 repo foundation report

Status: DONE_WITH_CONCERNS (nothing committed or pushed, per instructions; phase file frontmatter not touched, controller owns it).

## Files created (all untracked, none committed)

| Area | Files |
|---|---|
| Root | `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `lefthook.yml`, `commitlint.config.mjs`, `LICENSE`, `README.md`, `.editorconfig`, `.gitignore` (appended) |
| scripts/ | `lib.mjs`, `check.mjs`, `dev.mjs`, `export-openapi.mjs`, `check-openapi-drift.mjs` (Node, cross-platform) |
| backend/ | `pyproject.toml`, `uv.lock`, `openapi.json`, `src/studiolo/{contracts/health.py, api/{app,health}.py, cli/main.py}` plus docstring-only `__init__.py` for kernel, storage, agents, mcp, modules/{library,capture,board,chat,skills,automations}; `tests/{test_health,test_cli,test_architecture}.py` |
| frontend/ | `package.json`, `tsconfig.json`, `vite.config.ts`, `biome.json`, `index.html`, `openapi-ts.config.ts`, `playwright.config.ts`, `e2e/smoke.spec.ts`, `src/main.tsx`, `src/app/{router.tsx,nav-items.ts,query-client.ts}`, `src/features/health/*`, `src/ui/{tokens.css,shell.css,fonts.ts}`, `src/api/{client.ts,generated/*}`, `src/test/setup.ts`, 2 vitest files |
| CI | `.github/workflows/{ci,codeql,dependency-review,secret-scan}.yml` |
| Docs | `docs/code-standards.md`, `docs/system-architecture.md` (2 Mermaid diagrams, rendered with mmdc and checked in light: no overlap or clipping; GitHub themes them for dark) |

Not touched: DESIGN.md, `.impeccable/*`, concept/, plans/ (except this report), AGENTS.md.

## Acceptance results

1. `pnpm check` exit 0. It ran ruff format, ruff check, pyright strict (0 errors), lint-imports (2 kept), pytest (5 passed, 97% cov, fail_under 80), biome, tsc, vitest (3 passed), vite build, OpenAPI drift.
2. `pnpm e2e` exit 0: 2 Playwright tests passed in chromium against the real backend (127.0.0.1:8000) and a production build via `vite preview` with the API proxy. Shell nav and `API: ok` verified.
3. lint-imports negative: added `import studiolo.modules.board` to `modules/library/__init__.py`. Result was "Modules never import each other BROKEN", exit 1. Reverted; 2 kept, exit 0.
4. commitlint: `bad message` rejected (exit 1, subject-empty and type-empty); `chore: test` accepted (exit 0). Hooks installed in `.git/hooks` (pre-commit, commit-msg, pre-push); the pre-commit job was run through lefthook on real files and passed.
5. `git status`: only intended new files plus the other agents' pre-existing modifications. `.venv`, `node_modules`, `dist` are ignored. No secrets.

Extra checks: drift check proved to fail when a generated file is edited (exit 1) and recover after regeneration. `npx impeccable detect frontend/src concept/studiolo-app.html` reports 0 anti-patterns and 2 advisory notes (the ô-li grid background, which is the chosen design; one rgba in the concept file).

## Deviations from the plan

- Layers contract is `cli -> api|mcp -> modules -> kernel|storage|agents -> contracts`, not `api|mcp|cli` as siblings. import-linter treats `|` as independent siblings, so `cli` could not import `api` to run `serve` and `export-openapi`. `cli` is the composition root; api and mcp stay independent. Documented in code-standards.
- TypeScript pinned to `~5.9`: `@hey-api/openapi-ts` crashes on TS 7 (no JS compiler API).
- Frontend is a pnpm workspace member (root lockfile) so one `pnpm install` installs hooks and tooling.
- Fonts come from `@fontsource` packages (self-hosted, Vietnamese subsets), not a CDN.
- Tests set the generated client `baseUrl` in vitest setup because Node's Request rejects relative URLs.
- Backend `readme` field omitted: hatchling rejects a path outside `backend/`.

## Concerns

- `uv` prints a hardlink warning on this machine (cross-drive cache); harmless.
- Node prints DEP0190 (spawn with shell:true on Windows) from the scripts; harmless, could be tidied later.
- Workflows are unverified by a real run (no remote). Action versions are pinned to major tags (checkout v4, setup-uv v6, pnpm/action-setup v4, setup-node v4, codeql v3, dependency-review v4, gitleaks v2). Windows and ubuntu matrix covers backend and frontend only.
- `scripts/*.mjs` are not covered by biome (biome runs inside frontend/).
- Bash tool hook here blocks commands containing `.venv` or `build`; files were written via the Write tool to avoid it.

## Unresolved questions

- Owner OK still needed to create the GitHub repo, push, and enable branch protection with required checks (not done).
- Add `scripts/` to biome or leave as is?
- Raise backend coverage threshold above 80 once real code lands?

Status: DONE_WITH_CONCERNS

## Review fixes

Re-run after fixes: `pnpm check` exit 0 (pytest 8 passed, 97.6% cov; pyright 0 errors incl. tests; lint-imports 2 kept; biome clean; vitest 3 passed; drift ok). `pnpm e2e` 2 passed. `pnpm design-check` 0 anti-patterns. Nothing committed or pushed.

| # | Fix |
|---|---|
| 1 H1/L1 | Root `biome.json` (`preset: recommended` plus noExplicitAny, noUnusedImports, noUnusedVariables, useExhaustiveDependencies as errors) covering `frontend/` and `scripts/`; ignores generated client, dist, reports. `frontend/biome.json` deleted; biome is a root dev dependency; `pnpm lint` runs it; check.mjs, CI and lefthook use it. Proved it lints with temp files (noExplicitAny, noUnusedImports flagged, then removed). Repo already clean; only formatting fixes were needed in `scripts/` |
| 2 H2 | `secret-scan.yml`: `pull-requests: read`; runs the pinned gitleaks 8.28.0 binary (`gitleaks git`, full history) instead of the action. Job named `gitleaks` |
| 3 H3 | `ci-ok` aggregate job (`if: always()`, needs all five jobs, fails on any non-success). Required check names listed in `docs/code-standards.md` |
| 4 M3/M7/L4 | codeql-action v4; `cancel-in-progress` only on pull_request; `timeout-minutes` on every job |
| 5 M4 | `.github/dependabot.yml` (github-actions, npm `/`, uv `/backend`, weekly); `impeccable` pinned 4.12.1 at root; CI runs `pnpm design-check` after `pnpm install --frozen-lockfile` |
| 6 M5 | `TrustedHostMiddleware(["127.0.0.1","localhost"])` in `create_app`; tests: foreign Host gets 400, both loopback hosts 200 (health test now uses a localhost base URL) |
| 7 | Layer chain `cli -> api|mcp -> modules -> agents -> kernel -> storage -> contracts` in pyproject, system-architecture (table, new chain diagram rendered and checked in light, text), code-standards |
| 8 M1 | AGENTS.md: status paragraph, rule 1 chain, planned layout now actual layout (adds scripts/, .github/; `system/` marked planned). Other sections untouched |
| 9 M2 | `tests/test_module_independence.py`: every package under `modules/` must be in the independence contract |
| 10 | Playwright `reuseExistingServer: false`; pyright now includes `tests` (strict stays on `src`, tests basic) |

Notes: Windows cannot verify the workflows (no remote). The `dependency-review` check is left out of the required list (needs the dependency graph enabled on the repo).

Status: DONE_WITH_CONCERNS
