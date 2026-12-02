# Code review: phase 03 repo foundation (2026-12-02)

Reviewer: code-reviewer subagent. The reviewer re-ran `pnpm check` (exit 0) and `pnpm e2e` (2/2 passed). actionlint was not available, so the workflows were reviewed by hand.

| ID | Sev | Finding | Disposition |
|---|---|---|---|
| H1 | High | `frontend/biome.json` uses `preset: none`, so Biome does no linting | Fix: root biome.json, recommended rules + noExplicitAny etc. |
| H2 | High | gitleaks job lacks `pull-requests: read` | Fix |
| H3 | High | branch protection needs stable check names | Fix: aggregate `ci-ok` job + names listed in code-standards |
| M1 | Med | AGENTS.md rule 1 and layout are stale after the cli composition-root change | Fix (together with the layer chain decision below) |
| M2 | Med | independence contract hard-lists modules | Fix: test that the contract covers all module dirs |
| M3 | Med | codeql-action v3 | Fix: v4 |
| M4 | Med | floating tags, no dependabot, `npx --yes impeccable` | Fix: dependabot + pinned devDependency |
| M5 | Med | no Host allow-list (DNS rebinding) | Fix: TrustedHostMiddleware + test |
| M6 | Med | dependency-review needs GHAS on a private repo | Open: depends on repo visibility (owner) |
| M7 | Med | concurrency cancels main runs | Fix |
| L1–L7 | Low | scripts unlinted, drift check edge cases, e2e reuses servers, no timeouts, tests not type-checked, DEP0190, token subset | L1, L3, L4, L5 fixed; L2, L6, L7 accepted for now |

Controller decision: the layers below `modules` become a chain, `agents → kernel → storage → contracts` (they were siblings). Phase 4's approval gate persists through storage, and agents read the kernel registry.
