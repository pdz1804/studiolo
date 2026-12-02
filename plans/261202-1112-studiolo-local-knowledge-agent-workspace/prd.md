---
title: "Studiolo — PRD v1"
status: draft-v1
owner: Phu Nguyen
created: 2026-12-02
license-intent: MIT
---

# Studiolo — Product Requirements (v1)

> A private study for one learner. Studiolo keeps what you learn, what you must do, and the agents that help you, in one local app that coding agents can also use.

## 1. Name

| Candidate | Meaning | GitHub (in:name) | npm | PyPI | Verdict |
|---|---|---|---|---|---|
| **Studiolo** | Renaissance scholar's private study: books, instruments, work in one room | 126 hits, none notable (top 9★) | free | free | **Recommended** |
| Sotay | Vietnamese *sổ tay*, "handbook / notebook" | 341 hits, top 3★ | free | free | Strong local story, weaker abroad |
| Khobau | Vietnamese *kho báu*, "treasure vault" | 23 hits, top 1★ | free | free | Hard to pronounce outside VN |
| Cairnly | Cairn = stacked stones marking a trail (milestones) | 9 hits, top 2★ | free | free | Coined suffix feels SaaS-y |
| ~~Cairn, Tessera, Trellis, Lodestar, Marginalia, Gleaner, Inkwell~~ | — | taken by notable repos/packages | taken | taken | Rejected |

Checked 2026-12-02 with `gh api search/repositories`, `npm view`, `pypi.org/pypi/<n>/json`. Trademark clearance not done (needed before public launch).

Naming law: **Studiolo** is the only brand word. Every component is named by function (Library, Board, Agent Runtime…). Vendors appear only in binding tables.

## 2. Problem

| Today | Pain |
|---|---|
| Links saved in browser tabs, chats, Notion, Zalo-to-self | Learned material is scattered and never revisited |
| To-dos in a separate tool | Learning never turns into action; tasks lose the "why" |
| Coding agents (Claude Code, Codex) do the reading | Their output dies in a terminal scrollback |
| Earlier attempts (`Personal-Knowledge-Base`, `graph-knowledge-base`) | Mongo + Neo4j + Redis in Docker → would not start on Windows; project stalled on infra, not features |

## 3. Users

| Persona | Need | Primary surfaces |
|---|---|---|
| **Learner-engineer** (Phú, v1 user) | Capture a link, let an agent distill it, revisit it, turn it into tasks | Capture, Library, Board, Chat |
| **Coding agent** (Claude Code / Codex / any MCP client) | Read and write knowledge and tasks without screen-scraping | MCP server, CLI |
| **Builder-contributor** (OSS, post-MIT) | Add a module, skill, or automation without touching the core | Action Registry, Skills, plugin API |

## 4. User stories (v1 scope ✓ / later ◇)

| # | As a… | I want to… | So that… | Scope |
|---|---|---|---|---|
| L1 | learner | paste a URL and get a distilled note (summary, key ideas, milestones, source quote) | I keep the value, not just the link | ✓ |
| L2 | learner | file notes into collections + tags and see them as cards / list | I can find and browse what I learned | ✓ |
| L3 | learner | search everything (keyword + meaning) | recall beats re-reading | ✓ |
| L4 | learner | review due items (spaced repetition) | knowledge sticks | ◇ |
| L5 | learner | follow a learning path with milestones | big topics feel finite | ◇ |
| A1 | coding agent | call `library.add_note`, `board.create_task` over MCP | my work lands in Studiolo | ✓ |
| B1 | learner | see tasks as a kanban board and drag cards between columns | I plan visually | ✓ |
| B2 | learner | switch to list view, filter by due / priority / must-can-should | I triage quickly | ✓ |
| B3 | learner | link a task to the notes that motivated it (two-way) | tasks keep their "why" | ✓ |
| C1 | learner | chat with an agent grounded in my library and board, with citations | I ask, not dig | ✓ |
| C2 | learner | see each agent run step by step (tools called, approvals) | I trust what it did | ✓ |
| S1 | builder | drop a `SKILL.md` folder in and have agents use it | capabilities grow without code changes | ✓ |
| S2 | learner | create an automation ("every Sunday 20:00 → weekly digest") | routine work runs itself | ✓ |
| X1 | learner | clip a page from the browser | capture without context switch | ◇ |
| X2 | learner | see a graph of notes ↔ tasks | spot clusters and gaps | ◇ |

## 5. Core flows

### 5.1 Capture → Distill → Library
1. The user pastes a URL, or an agent calls `capture.submit`.
2. A fetcher saves a readable snapshot. The snapshot is marked untrusted content.
3. The Distill agent, a skill-driven agent with low authority (read-only plus `library.draft`), produces a draft note.
4. The user reviews and accepts the draft.
5. The note is written into the vault as `vault/<collection>/<slug>.md`.
6. The index updates: full-text index (FTS) and chunk embeddings.
7. An event `note.created` is emitted.

### 5.2 Task lifecycle
`inbox → todo → doing → review → done`, with `blocked` reachable from any column. Each task carries:
- a priority class: **must / should / could**;
- a due date;
- links to notes;
- an optional agent assignee.

### 5.3 Agent run
Each agent run goes through these steps:
1. The user, an automation or MCP starts a run.
2. The Agent Runtime resolves the Model Profile.
3. It loads the skill and the tool list (a subset of the Action Registry).
4. The model calls tools inside a loop.
5. Write actions pass through an approval gate.
6. Every step is recorded to the run log.
7. Chat streams the run's progress.

## 6. Architecture

### 6.1 One Action Registry (the core principle)
Every module registers **actions** with this shape:

```
{ id, input schema, output schema, permission: read|write|dangerous, handler }
```

Four surfaces call the **same** registry:

| Surface | Transport | Auth |
|---|---|---|
| Web UI | HTTP (typed client) | per-launch token, loopback only |
| Built-in agents | in-process tool adapter | run-scoped authority |
| MCP server | stdio + Streamable HTTP | token, per-client scopes |
| CLI `studiolo <action>` | HTTP to local server | token file |

Adding a feature means adding a module that registers actions. The UI, agents, MCP and CLI pick it up automatically.

### 6.2 Layers

| Layer | Contents |
|---|---|
| Surfaces | Web UI · MCP server · CLI · (later) desktop shell, browser clipper |
| Application | Action Registry · Event Bus · Approval Gate · Scheduler |
| Modules | Library · Capture · Board · Chat · Agents · Skills · Automations · Search · Settings |
| Agent Runtime | Model Profiles · Tool adapter · Run log · Context builder |
| Storage | Vault (Markdown files) · SQLite (tasks, chats, runs, index, embeddings) · OS keychain (secrets) |

### 6.3 Stack choice (trade-off review, 2026-12-02, owner-requested)

| Criterion | Weight | A · TS only (Hono + AI SDK) | **B · Python + React/TS (FastAPI + pydantic-ai)** | C · Python + LangGraph |
|---|---|---|---|---|
| Agent harness: skills, approvals, permissions, saved runs, sub-agents | 25% | 3 | **5**: Harness ships Skills, Permissions, deferred-tool approvals, a SQLite ConversationStore, StepPersistence and sub-agents | 4 |
| Real token streaming to the UI | 15% | 5 | **5**: `VercelAIAdapter` / AG-UI stream `run_stream_events()` as SSE into `useChat` | 4 |
| Ingestion: web text, PDF, transcripts, local embeddings, Vietnamese tokenizing | 20% | 2 | **5** | 5 |
| Owner's strength and contributor pool | 10% | 3 | **5** | 5 |
| Type safety across the API boundary | 10% | 5 | 4: OpenAPI → generated TS client, drift check in CI | 3 |
| Packaging as a desktop app | 10% | 5 | 3: needs a Python sidecar | 3 |
| Few moving parts | 10% | 5 | 3 | 2 |
| **Weighted score** | | 3.70 | **4.50** | 3.90 |

Recommendation: **B**. The facts were checked against the docs of pydantic-ai v2.77 (released 27 Nov 2026) and AI SDK v6.

**Real streaming is a hard rule.**
- Chat and run endpoints stream `Agent.run_stream_events()` via `VercelAIAdapter.dispatch_request()` as SSE.
- Never call `run()` or `run_sync()` and then chunk the result.
- No gzip or buffering on SSE routes. Send `Cache-Control: no-cache` and `X-Accel-Buffering: no`.
- A test with a scripted streaming model proves the first frame reaches the client before the model's last token. Playwright checks that the answer grows on screen.
- Board and run-trace updates use SSE from the event bus, with `Last-Event-ID` resume.

| Capability | Default | Alternate |
|---|---|---|
| Server | Python 3.12 · FastAPI · Uvicorn · uv | Litestar |
| Agent runtime | pydantic-ai + pydantic-ai-harness | LangGraph |
| Agent definitions | pydantic-ai Agent Specs (YAML) | — |
| Stream protocol | Vercel AI Data Stream over SSE (`sdk_version=6`) | AG-UI |
| UI | React 19 · TS · Vite · TanStack Router/Query · AI SDK UI `useChat` · dnd-kit | — |
| API contract | Pydantic → OpenAPI → `@hey-api/openapi-ts` | orval |
| Storage | SQLite · SQLAlchemy 2 · Alembic · FTS5 · sqlite-vec | libSQL |
| Ingestion | trafilatura · PyMuPDF · YouTube transcripts | Docling |
| Embeddings | fastembed (local) or Ollama | provider APIs |
| MCP | official `mcp` Python SDK (server); pydantic-ai MCP client | — |
| Quality tools | ruff · pyright · pytest │ biome · tsc · vitest · Playwright | — |
| Desktop (phase 9) | Tauri 2 + PyInstaller sidecar, or Electron | — |

### 6.3b Agents and skills: System and Yours, invoked with @ and /

| | System | Yours |
|---|---|---|
| Agent | `system/agents/*.yaml` (read-only, ships with the app) | `vault/.studiolo/agents/*.yaml` (made in the builder or by hand) |
| Skill | `system/skills/<name>/SKILL.md` | `vault/.studiolo/skills/<name>/SKILL.md` (written by you or drafted by Skill Writer) |
| Authority | A validated manifest grants the allowed actions. Writes stop at the approval gate, and tainted writes always ask. | same |

- `@` opens an agent picker (Yours first, then System). `/` opens a skill picker.
- Both work in Chat, task comments, note margins and Ctrl K.
- `@new-agent` and `/new-skill` open the builders.
- The trigger picks who or what starts; the model still decides intent.

### 6.4 Repository layout (superseded: see AGENTS.md "Planned layout", Python backend + React frontend)

```
studiolo/
  apps/
    server/        # Hono server: mounts registry over HTTP, hosts MCP endpoint
    web/           # React UI
    cli/           # thin client over HTTP
  packages/
    kernel/        # Action Registry, Event Bus, Approval Gate, Scheduler, errors
    storage/       # SQLite schema + migrations (Drizzle), vault fs adapter, index
    agent-runtime/ # Model Profiles, tool adapter, run log
    modules/
      library/ capture/ board/ chat/ agents/ skills/ automations/ search/ settings/
    ui/            # design-system components + tokens (from DESIGN.md)
    contracts/     # shared zod schemas + generated types
  skills/          # bundled SKILL.md folders (distill, weekly-digest, …)
  docs/            # architecture, code-standards, ADRs
```

Dependency rule (enforced by lint): `apps → modules → kernel/storage/agent-runtime → contracts`. A module never imports another module; modules depend on versioned contracts and emit events. Cross-module workflows live in application services (not UI, not handlers).

### 6.5 Data model (v1)

| Entity | Lives in | Key fields |
|---|---|---|
| Note | vault `.md` + SQLite index row | id, path, title, collection, tags[], source_url, status (draft/accepted), created, updated, content_hash |
| Chunk | SQLite | note_id, ord, text, **embedding_model_id, dim, normalization**, vector |
| Collection | SQLite | id, name, parent_id, icon |
| Task | SQLite | id, title, body_md, column, priority (must/should/could), due, order_key, assignee (user/agent id) |
| Link | SQLite | from (note/task), to (note/task), kind (motivates/references/blocks) |
| SourceSnapshot | SQLite + `snapshots/` files | id, url, local_path, sha256, fetched_at, attribution, retention |
| NoteVersion | SQLite | note_id, version, diff, author (user / agent run) |
| Thread / Message | SQLite | thread_id, role, parts (text/tool-call/tool-result/citation) |
| AgentProfile | SQLite | id, name, model_profile, skill_ids[], allowed_actions[] |
| Run / RunStep | SQLite | run_id, trigger, status, step kind, action id, input/output hash, approval |
| Automation | SQLite | id, trigger (cron/event/file), agent_profile, input template, enabled |
| Skill | filesystem `skills/<id>/SKILL.md` | name, description, allowed actions |

## 7. ADRs

| # | Decision | Alternatives | Why |
|---|---|---|---|
| ADR-01 Shape | Local web app first (server on 127.0.0.1 + browser UI); desktop shell wraps same UI later | Desktop day one | One codebase; fast loop; Windows desktop traps (stale sidecars, process trees, updater manifests) handled once, later |
| ADR-02 Language | Python core (FastAPI, uv) and a React/TS UI; an OpenAPI contract with a generated client (Accepted 2026-12-02) | TypeScript end to end | Weighted review 4.50 vs 3.70 (§6.3) |
| ADR-03 Agent runtime | pydantic-ai + harness; real SSE via `run_stream_events()`; approvals as deferred tools; agents as YAML Agent Specs bound to Model Profiles (Accepted) | LangGraph; Vercel AI SDK; hand-written loop | Framework-native streaming and approvals; one format for System and Yours |
| ADR-04 Storage | The vault is the source of truth for **accepted** notes, with canonical frontmatter and a stable UUID. One write service handles every write: temp-file + atomic rename, a SQLite transaction plus outbox, origin markers so the watcher ignores self-writes, and deterministic `reindex`/`repair`. SQLite holds everything else. | Mongo / Neo4j / Postgres | Zero Docker; agents read files; Obsidian/git-friendly |
| ADR-05 Core | Single Action Registry. Each action declares `surfaces` (explicit; nothing is exposed to MCP or agents by default), scopes, idempotency key, transaction boundary, emitted events (via outbox) and a contract version. | Per-surface APIs | One place to extend; exposure is a deliberate choice |
| ADR-06 Extensions | `SKILL.md` = instructions/discovery only. A validated manifest grants each skill its allowed actions. Automations = trigger → agent run. Plugin API post-v1. | Custom DSL | A skill never exceeds its grants |
| ADR-07 Security | Loopback bind. Per-client scoped tokens, Origin/CSRF validation, rate limits. Taint/provenance tracked on context and tool calls: a write influenced by untrusted content needs explicit user confirmation. Audit log. MCP over stdio is the default; Streamable HTTP MCP is opt-in. | Detection-only injection filters | Attenuation is enforceable; detection is not |
| ADR-08 Embeddings | Every chunk stores embedding model id + dim + normalization from migration 1; changing model = background re-embed | Single implicit model | Mixed-model vectors fail silently |
| ADR-09 License | MIT from the first public commit/release; THIRD_PARTY_NOTICES process from day one | Apache-2.0; decide later | Owner's intent; retrofitting a license is messy |

## 8. Code standards (summary — full doc in repo `docs/code-standards.md` at phase 3)

| Area | Rule |
|---|---|
| Language | TS `strict`, no `any` without a comment; zod at every boundary |
| Files | kebab-case; ≤ 300 lines per file as a smell threshold |
| Errors | typed `AppError` with code; never throw strings |
| Tests | Vitest unit per action; contract tests per registry surface; Playwright e2e for capture→note and drag-card |
| Hooks | pre-commit (Biome format+lint on staged) · commit-msg (conventional commits) · pre-push (typecheck + unit tests) |
| CI | lint · typecheck · test + coverage · build · e2e · CodeQL · secret scan · dependency review · `impeccable detect` on UI |
| Repo rules | branch protection on `main`, required checks, squash merge |
| Docs | ADR per decision in `docs/adr/`; architecture doc updated with each module |

## 9. Non-functional requirements

| NFR | Target |
|---|---|
| Install | `pnpm i && pnpm dev` works on Windows/macOS/Linux, no Docker |
| Cold start | server ready < 2 s |
| Search | < 150 ms p95 on 10k notes |
| Offline | Ollama chat + local embedding model (e.g. `nomic-embed-text`) pulled during onboarding; keyword-only search fallback when embeddings unavailable |
| Automations | run only while Studiolo is running; on start each missed schedule runs once; local time zone; failures retried 3x with backoff |
| Safety | automatic SQLite backup before each migration; `studiolo backup` / `restore` / `doctor` |
| Privacy | no telemetry by default; nothing leaves the machine except chosen model calls |
| Accessibility | WCAG 2.2 AA; full keyboard kanban (move card with keys) |
| Data portability | vault is plain Markdown; `studiolo export` dumps SQLite to JSON |

## 10. Success metrics (personal v1)

| Metric | Target after 4 weeks of use |
|---|---|
| Notes captured per week | ≥ 10 |
| Captured links with accepted distilled note | ≥ 70% |
| Tasks linked to ≥ 1 note | ≥ 40% |
| Agent-originated writes via MCP | ≥ 20% of new notes |
| Weekly digest automation ran on schedule | 4/4 |

## 11. Roadmap (one `/cook` per wave, pause between waves)

| Phase | Wave | Exit criteria |
|---|---|---|
| 01 | Name + PRD | this doc + artifact |
| 02 | Impeccable design | PRODUCT.md, DESIGN.md, UI concept artifact |
| 03 | Repo foundation | monorepo, standards, hooks, CI green, MIT, branch protection |
| 04 | Core kernel | registry + event bus + storage + vault; contract tests green |
| 05 | Library + Capture + minimal agent loop | URL → Distill (minimal runtime, single profile, approvals) → draft → accept → vault; search works |
| 06 | Board | kanban + list, drag + keyboard move, note links |
| 07 | Chat + profiles + MCP | grounded chat with citations; more profiles; Claude Code adds a note over MCP |
| 08 | Skills + Automations | weekly digest runs on cron; skill folder hot-loads |
| 09 | Desktop shell | signed installer on Windows; shell + server die together |

## 12. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope creep (it is "everything app") | never ships | modules gated by roadmap; registry makes later features cheap |
| Prompt injection via captured pages | agent writes garbage / exfiltrates | ADR-07 attenuation + approval gate + no network tools in Distill |
| Vault ↔ index drift (user edits .md outside) | stale search | file watcher + content_hash reindex; `studiolo reindex` |
| Embedding model change | silent bad recall | ADR-08 |
| Desktop packaging on Windows | late slip | ADR-01: web first; phase 9 isolated |

## 13. Added after Codex review (2026-12-02, verdict REVISE, all applied)

| Feature | Scope |
|---|---|
| Review inbox (drafts, failed captures, pending approvals) | v1 |
| Note history / diff / restore | v1 |
| Backup, restore, health check | v1 |
| Recurring tasks with completion history | later |
| Importers: Obsidian vault, browser bookmarks | later |

Review report: `../reports/codex-prd-review-261202-studiolo-report.md`.

## 14. Open questions
- Trademark check for "Studiolo" before public release.
- Sync across devices (git-backed vault vs. none) — post-v1.
