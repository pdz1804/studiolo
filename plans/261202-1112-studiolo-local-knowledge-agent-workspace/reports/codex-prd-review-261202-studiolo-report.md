# Verdict: REVISE

The direction is strong: local-first, SQLite, and a modular action boundary directly address the prior Docker failure. It is not implementation-ready until persistence, agent authority, and phase dependencies are made concrete.

## Name

Keep **Studiolo**. It is distinctive, fits the “private study” concept, and avoids tying the product to a specific feature or vendor. Run trademark clearance before public release.

## ADR review

| ADR | Decision | Reason |
|---|---|---|
| ADR-01 | KEEP | Local web first is the lowest-friction Windows path; desktop packaging can remain a later concern. |
| ADR-02 | KEEP | TypeScript is the pragmatic single-runtime choice for React, MCP, and model providers. |
| ADR-03 | CHANGE | Use Vercel AI SDK for provider/tool streaming primitives, but own the bounded, persisted run loop; do not adopt LangGraph.js for v1. |
| ADR-04 | CHANGE | Vault-as-source-of-truth is right for accepted notes only, but needs canonical frontmatter, stable IDs, atomic writes, and a defined SQLite reconciliation protocol. |
| ADR-05 | CHANGE | Keep one Action Registry, but actions must be explicitly exposed per surface—never automatically available to UI, MCP, CLI, and agents. |
| ADR-06 | CHANGE | `SKILL.md` should be discovery/instructions, not executable authority; require a validated manifest and explicit allowed-action grants. |
| ADR-07 | CHANGE | Retain capability attenuation and approval gates, but add origin/CSRF protections, scoped capability tokens, auditability, and disable network MCP by default. |
| ADR-08 | KEEP | Storing model ID, dimensions, and normalization prevents invalid vector comparisons after a model change. |
| ADR-09 | CHANGE | Declare MIT at the first public commit/release, not “later”; add a third-party notices process from day one. |

## Blockers

| Issue | Concrete fix |
|---|---|
| Roadmap contradiction: Phase 5 requires the Distill agent, but agent runtime arrives in Phase 7. | Move a minimal runtime/tool-loop and approval flow into Phase 5, or make first capture explicitly manual. |
| Vault and SQLite can diverge or partially commit. | Define a single write service: stable UUID in Markdown frontmatter, atomic temp-file rename, SQLite transaction/outbox, origin markers for watcher events, and deterministic `reindex`/repair. |
| Action Registry lacks transaction, idempotency, and exposure semantics. | Add action metadata for scopes, surface exposure, idempotency key, transaction boundary, event/outbox behavior, and versioned contracts. |
| Automations cannot reliably run if the local server/browser is closed. | Define v1 as “runs only while Studiolo is running,” or add a Windows Task Scheduler launcher plus missed-run, timezone, and failure/retry rules. |
| “Offline with Ollama” is underspecified. | Specify a local embedding model, model-install/onboarding flow, resource expectations, and keyword-only fallback when Ollama or embeddings are unavailable. |

## Major issues

| Issue | Concrete fix |
|---|---|
| Captured snapshots are mentioned but have no storage model or retention policy. | Add `SourceSnapshot`/attachment entities, local path/hash, fetch time, source attribution, retention/delete behavior, and export behavior. |
| “Captured content makes authority read-only” is too coarse for legitimate user-directed workflows. | Use taint/provenance on context and tool calls; require explicit user confirmation for writes influenced by untrusted content. |
| Local API/MCP threat model is incomplete. | Bind loopback by default, use per-client scoped tokens, validate browser Origin/CSRF, rate-limit, and make Streamable HTTP MCP opt-in. |
| No backup, recovery, or schema migration requirement. | Add automatic SQLite backup before migrations, restore verification, vault backup guidance, and downgrade/repair behavior. |
| “Module never imports another module” may force awkward orchestration. | Allow modules to depend on versioned contracts and emit events; put cross-module workflows in application services, not UI or handlers. |

## Worth adding

1. A review inbox for draft notes, failed captures, and pending agent approvals.
2. Note history/diffs with restore, especially for agent-originated edits.
3. A local backup/restore command and health check.
4. Task recurrence with explicit completion history.
5. Importers for Markdown/Obsidian and browser bookmarks.