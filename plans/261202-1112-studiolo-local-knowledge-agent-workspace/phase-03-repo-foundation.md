---
title: "Repo foundation"
status: pending
priority: P1
---

# Phase 03 — Repo foundation

Files: package.json, pnpm-workspace.yaml, turbo.json, biome.json, tsconfig.base.json, .husky/*, commitlint, .github/workflows/{ci,codeql}.yml, LICENSE (MIT), NOTICE, docs/{code-standards,system-architecture}.md, docs/adr/0001-0009.

Steps: scaffold apps/{server,web,cli} + packages/{kernel,storage,agent-runtime,contracts,ui,modules/*} empty with build+test; dependency-cruiser rule apps→modules→kernel→contracts, modules never import modules; hooks pre-commit/commit-msg/pre-push; CI all dimensions incl. `impeccable detect --sarif`.

Validation: CI green on a PR; branch protection with required checks verified via gh api.
Risk: over-scaffolding — empty packages only, no features.
