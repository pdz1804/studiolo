# System architecture

How Studiolo is put together. The decisions behind it are in [docs/adr/](adr/). Rules for contributors are in [AGENTS.md](../AGENTS.md).

## Layers and dependency direction

Imports point downward only. Siblings in one band never import each other. import-linter enforces this in CI and in `pnpm check`.

| Band | Packages | Role |
|---|---|---|
| Composition | `cli` | Builds the app, runs `serve`, `mcp`, `agent`, notes/approvals commands and one-off tools (`doctor`, `backup`, `reindex`, `import`, `export-openapi`) |
| Surfaces | `api`, `mcp` | Transports that expose registered actions |
| Modules | `modules/{library,capture,board,chat,skills,automations,settings}` | Features. Independent of each other |
| Agents | `agents` | Agent runtime; reads the Action Registry in `kernel` |
| Kernel | `kernel` | Action Registry and approval gate; persists through `storage` |
| Storage | `storage` | Vault write service and SQLite |
| Contracts | `contracts` | Pydantic types and error codes shared by every layer |

```mermaid
flowchart TD
  CLI["cli (composition root)"] --> SURF["api | mcp"]
  SURF --> MODS["modules (independent of each other)"]
  MODS --> AGENTS["agents"]
  AGENTS --> KERNEL["kernel"]
  KERNEL --> STORAGE["storage"]
  STORAGE --> CONTRACTS["contracts"]
```

Cross-module workflows (for example "capture a page, then file a task") live in application services above the modules, not in a module.

## The Action Registry hub

Every capability is one typed action: input and output schemas, a permission (`read`, `write` or `dangerous`) and the surfaces it is exposed on. Nothing is exposed to MCP or agents by default.

```mermaid
flowchart LR
  UI["Web UI<br/>HTTP + typed client"] --> REG
  AG["Built-in agents<br/>tool adapter"] --> REG
  MCP["MCP server"] --> REG
  CLI["CLI"] --> REG

  REG{{"Action Registry<br/>schemas, permission, surfaces"}}
  REG --> GATE["Approval gate"]
  GATE --> MOD["Modules<br/>library, capture, board,<br/>chat, skills, automations, settings"]
  MOD --> VAULT[("Vault<br/>Markdown notes")]
  MOD --> DB[("SQLite<br/>tasks, chats, runs, index")]
  MOD -.-> KEY[("OS keychain<br/>secrets")]
```

Adding a feature means adding a module that registers actions. The UI, agents, MCP and CLI pick it up through the registry. Writes pass the approval gate; writes influenced by untrusted web content always ask the user.

## Storage

- **Vault**: Markdown notes on disk. Notes are written only through the write service: a UUID in the frontmatter, a temp file then an atomic rename, and a database transaction plus outbox.
- **SQLite**: everything else (tasks, chats, runs, search index, embeddings with their model, dimension and normalization).
- **OS keychain**: API keys and tokens. Nothing secret lives in the repo or the vault.

## Kernel runtime

- **One invoke path.** Every surface calls `invoke(kernel, name, input, caller)`: surface check, input validation, idempotency, approval gate, handler in one transaction, commit, outbox relay.
- **Approval gate.** A write or dangerous action called from the `agent` surface, from an outside principal (MCP or `studiolo agent`), or from any surface with a tainted context, is stored as a pending approval. `approvals.decide` runs the stored invocation exactly once, or records a denial. Two kinds of action opt out with `gated=False`: the approval actions themselves (UI/CLI only), and `library.draft`, which can only insert a pending row into Inbox (never the vault or the notes index). Inbox is that action's approval step; only the owner's `library.review.accept` writes the note. In addition, `memory.propose` carries `automatic_chat_write`: it may save immediately only when the owner has turned off **Ask before remembering** on the **Memory** page and the call is an untainted chat run whose thread has never had an attachment (ADR 0013, proposed by Codex; the default asks first). All other agent writes wait for approval.
- **Write ordering.** Temp file (fsynced) then DB statements, then `os.replace`, then COMMIT. A failure before COMMIT rolls back and reverts the files; the vault stays the source of truth and `studiolo reindex` rebuilds the index.
- **Events.** Handlers write to the `outbox` in their transaction; the bus relays rows into `events` (monotonic id) and to subscribers. `GET /api/events` streams them as SSE and resumes from `Last-Event-ID`.
- **API guards.** Host allow-list (400), same-origin check (403), per-launch token (401; only `/api/health` is public). The token arrives either as a bearer header (the Vite dev proxy reads `<data>/session.token`) or, when `studiolo serve` serves the built frontend itself, as an HttpOnly, SameSite=Strict, `Path=/api` cookie set on the index response. A cookie-authenticated request that changes state must also carry an allowed `Origin`, so a cross-site page cannot ride the cookie. This lets the browser use `EventSource` for `/api/events`.
- **Data dir.** `STUDIOLO_HOME`, else the platformdirs user data dir. It holds `studiolo.db`, `vault/`, `backups/` (a copy is taken before any pending migration), `attachments/`, `session.token` and, for opt-in HTTP MCP, `mcp-<port>.token` while it runs.
- **CLI.** `studiolo reindex`, `doctor` and `backup` work on the same data dir.

## Library, capture and the first agent loop

- **Notes** live in the vault as Markdown with frontmatter (`id`, `title`, `status`, `tainted`, `tags`, `source_url`, `snapshot_id`, `author`, `collection` by name) and sit at `notes/<slug>.md`; a path never encodes filing and never moves. SQLite mirrors them (`notes`, `note_tags`, `note_props`, FTS, chunks) and `reindex` rebuilds the mirror, including collections and membership, from the files (a wiped database loses only collection descriptions). Renaming, deleting or restoring a collection rewrites the affected notes through the vault service in one transaction.
- **History.** The vault write service appends one `note_versions` row (full text, author) on every write, so no action can skip it. Rows are append-only.
- **Trash.** Notes move to `.trash/<id>.md` and collections get `deleted_at`. Deleting a collection strips the `collection` key from its notes and remembers them in SQLite; restoring re-adds it for those not filed elsewhere meanwhile. `library.notes.restore_version` writes an old version back as a new one (reason `restored from v<n>`).
- **Drafts and Inbox.** A draft is a `review_items` row (`pending`, `accepted` or `rejected`) with title, body, tags, `source_url`, `snapshot_id`, `run_id`, `author`, `tainted`, and two nullable JSON columns added by migrations `0021` (`questions_json`) and `0022` (`claims_json`). Old rows keep both NULL. `library.review.accept` writes the note through the write service and stores the questions as a `questions` list in the frontmatter; `sync_from_meta` mirrors that list into `note_props.questions_json`, which is what `library.recall.due` reads, so a reindex keeps them. Accepting never calls a model. Inbox is human-only (`library.review.*`, `capture.source`); agents only reach `library.draft`.
- **Claim checks.** `review_actions.verify_claims` marks a claim verified only when its verbatim quote occurs in the stored `source_snapshots.content` of the draft's snapshot, after line endings are normalised. There is no fuzzy matching. A missing quote, or a draft with no stored source, is flagged. A `snapshot_id` in `library.draft` must match the invoking run's snapshot, and MCP and CLI callers have none, so every claim they send is flagged. The check runs once, when the draft is saved; no confidence value is stored or shown.
- **Week goals and the strip.** `library.week.get` (UI and CLI only, `modules/library/week_actions.py`) reads live rows in the kernel clock's time zone. The goals use the rolling seven local days ending today, except the tasks ratio, which is a current snapshot. The strip covers the Monday-to-Sunday week. A ratio whose denominator is 0 and a strip value that no record can supply are `null`. The UI shows such a ratio as unknown; in the strip it leaves out a value that cannot exist and shows unknown only where a number is expected but missing. A count is 0 only when the records contain none.

| Today label | What is counted | Denominator | Target |
|---|---|---|---|
| Links kept | `source_snapshots` created in the window, every status (a failed link counts) | a count | 10 a week |
| Captures accepted | captures created in the window that have ended: an accepted draft, a rejected draft, a failed capture or a dismissed one. Queued, fetching, waiting or pending-draft captures are left out of both numbers | ended captures | 70% |
| Tasks linked to a note | live tasks in any column, Done included, with at least one live linked note | all live tasks (current snapshot) | 40% |
| Notes written by agents | live notes created in the window whose writer is `outside_agent` (MCP or CLI); the owner's notes and the built-in Distiller's do not count | all live notes created in the window | 20% |
| Weekly digest | successful `weekly-digest` runs in the four most recent Sunday 20:00 local slots that have passed; a slot without one is missed | 4 slots | 4 of 4 |

The Today next-action card and the "Notes accepted" and "Reviews finished" counts are read by the frontend (`today-logic.ts`) from data it already loads, not from these goals. Those two counts cover the last 7 x 24 hours, not the seven local days the goals use.
- **Capture.** `capture.submit` only queues a `source_snapshots` row (always `untrusted`). A `CaptureWorker` thread pool, started by the app and fed by the event bus (plus a start-up sweep), runs fetch, trafilatura, snapshot and the Distiller outside any write transaction. The fetcher allows only http(s), resolves each hop once and connects to that address, refuses non-public addresses, follows at most five redirects and caps the body at 5 MiB. Only code can allow loopback (tests inject it).
- **Distiller.** A pydantic-ai agent bound to the `fast` Model Profile (provider and model from `STUDIOLO_FAST_*`, key from the OS keychain with an env fallback). Its only tool calls `library.draft` through the kernel on the `agent` surface with the taint flag set, under a request and tool-call budget. It is asked to send one to three recall questions in the page's language and one claim per Key ideas point, each with its verbatim quote. Existing drafts and notes are never backfilled. Runs and steps are saved as they happen (`runs`, `run_steps`); the run is driven with `Agent.iter`, so a step is on disk before the next model call.
- **Search.** `search.query` fuses FTS5 keyword ranking (diacritics folded) with vector ranking when an embedder is active. Turning on **Search notes by meaning** in **Settings > Storage & search** (`settings.search.get|set`) downloads and uses the local embedding model; when the switch is off, an embedder from `STUDIOLO_EMBEDDING_MODEL` (optional `embeddings` extra) is used instead if one is configured. Chunks store `embedding_model_id`, `dim` and `normalization`; only vectors of the current model are compared. Vectors are filled by the `EmbeddingWorker` after commit (event-driven plus a start-up sweep), never inside a write transaction, so a slow model load cannot block writers. `system.info` reports `search_mode`.

## Board

- **Tables** (migration `0004_board`): `tasks` (ref `T-nnnn` from `board_counter`, `col`, `order_key`, priority, due, owner, `version`, `deleted_at`), `task_checklist`, `task_comments`, `task_notes` (task to note links), and `task_history` (append-only, a trigger refuses updates). Tasks live only in SQLite; there is no vault file.
- **Events.** Board actions publish `task.created`, `task.updated`, `task.moved`, `task.trashed`, `task.restored` and `task.purged` (payload `id`, `ref`) through the outbox. A move that changes nothing writes nothing and emits nothing.
- **Order keys.** Each column is ordered by `(order_key, id)`. Keys are fractional strings: a move between two neighbours takes a key strictly between theirs, so only the moved card is written. A key that grows past 16 characters, or neighbours with equal keys, trigger a rebalance of that column to evenly spaced short keys. The id breaks any remaining tie, so the order is always total. Restoring a trashed task reuses its old key when no live card in the column holds it, otherwise it goes to the end.
- **Approvals.** MCP and agent writes pend for approval like every other gated action; `board.proposals.list` reads them back from the approvals table by the `board.` action prefix. Lists carry one-line summaries; `approvals.get` reads one request with what it would change, so texts are compared only for the card that shows them.
- **Known debt.** The Library reads Board tables directly in SQL: `note_actions` joins `task_notes` and `tasks` for a note's linked tasks, and `trash_actions` unions `tasks` into the Trash list. Both should move behind board actions so the modules stay independent.

## Model Profiles, agents and the tool adapter

- **Profiles** (`agents/profile_store.py`, table `model_profiles`): `fast`, `deep`, `offline` and the owner's own. Resolution is database, then `STUDIOLO_<NAME>_*` environment, then nothing. Keys live only in the OS keychain (one entry per provider, per Windows user) and are never in the database, events, logs or API output. `profiles.models.list` (`agents/model_catalog.py`, UI and CLI only) asks the provider which chat models it offers, with the saved key or one typed but not saved yet; it stores nothing.
- **Agents** (`agents/specs.py`): System specs ship in `backend/src/studiolo/system/agents/*.yaml` (read-only); Yours are YAML files in `vault/.studiolo/agents`, deleted ones move to `agents-trash`. Specs name a profile, never a model id.
- **Tool adapter** (`agents/tools.py`): registry actions on the `agent` surface the spec grants become tools that call `invoke`. A write comes back as a pending approval and the tool says it has NOT happened; the adapter never passes `approved=True`. Once any tool result carries untrusted content (`tainted`), the run, and then the thread, is tainted: later calls carry the flag and dangerous actions are hidden and refused.

## Skills, automations and spaced review

- **Skills** (`agents/skills.py`, actions in `modules/skills`): a skill is a folder with a `SKILL.md` (Agent Skills format: frontmatter `name`, `description`, plus `allowed_actions`, the validated manifest grant; Markdown body; optional resource files). System skills ship in `backend/src/studiolo/system/skills/<name>/` (read-only); Yours live in `vault/.studiolo/skills/<name>/`, a deleted one moves to `skills-trash`. Every list reads the disk, so a folder dropped in by hand appears without a restart (the UI re-reads every 5 seconds and on events). Unknown grants and unparseable files are reported on the record (`unavailable_actions`, `error`), never fatal. Skill CRUD is owner-only (UI, CLI).
- **How a skill reaches an agent** (`agents/runtime.py`, shared by chat and automations): skills in an agent spec's `skills` add their instructions to every run; a skill invoked with `/name` (the chat request carries `?skill=`) adds its instructions for that run and narrows the tools to the intersection of the agent's grants and the skill's grants, so a skill never widens an agent. "Today" in the prompt comes from the kernel clock.
- **Finding tools** (ADR 0012; `agents/tool_guides.py`, `tool_index.py`, `tool_picker.py`, `storage/local_model.py`): the local model compares the current prompt and any previous user message with `backend/src/studiolo/system/tool_index.json`. Chat and headless runs share the picker. It starts with the granted tools from the seven always-loaded entries, including `memory.propose`, plus up to eight matches and tools already used in the thread. The model can reach deferred tools through `search_tools`, which uses the same index. Runs with 15 or fewer granted tools, or with a missing or failing local model, show all granted tools. `serve` downloads the model in the background; an OS lock next to the model folder lets only one process download at a time. A second process waits, then uses the finished files, or downloads them itself if the first one failed. The default agent `studiolo` is granted `*`; `skills.open` lets an agent read one of the skills it was offered.
- **Automations** (`modules/automations`, ADR 0011): tables `automations` and `automation_runs` (migration `0007`), a tick-driven `AutomationScheduler` started by the app lifespan only (the CLI and MCP processes never fire schedules), and a headless runner (`agents/headless.py`) that drives `Agent.iter` and saves steps like chat. Triggers: cron (own five-field parser, local time), app events from the outbox (allow-list: `capture.fetched`, `capture.failed`, `review.accepted`, `task.created`, `task.moved`, `recall.graded`), and polled vault paths. A missed cron run executes once on start; failures retry 3 times (30 s, 2 min, 8 min); one live attempt per automation. Whatever an automation's agent tries to change goes through the approval gate like any agent write. Every attempt is a row with status, attempt number, a plain-sentence error and a summary; the automation row mirrors the last outcome and the next run.
- **Events added**: `skill.saved`, `skill.deleted`, `automation.saved`, `automation.run_queued` (Run now, heard by the scheduler after commit), `automation.run` (status changes), `recall.graded`.
- **Spaced review** (`library.recall.*`, table `note_recall`): a simple SM-2 schedule stored per graded note. `library.recall.due` is readable by agents and returns each note's questions (or its title when it has none); only the owner grades (`library.recall.grade`, UI/CLI). The Recall page (`/recall`) shows the question first, reveals on `Space` and accepts grades `1`-`4` only after the reveal. Each grade's button preview is `RecallItem.previews` from `library.recall.due`, computed from the same schedule math as the grade (`_previews` beside `next_schedule`), so the dates shown are the dates the grade would store. The note reader keeps its own recall bar. Notes never graded count as due.
- **Bundled**: skills `weekly-digest` (reads the week's new notes and done tasks and files ONE draft through `library.draft`, so it lands in Inbox, never in the vault) and `spaced-review` (reads due notes and proposes one review task, which waits for approval); System agents `studiolo` (everyday assistant, granted `*`), `librarian` (answers from notes with citations), `planner` (proposes tasks), `distiller` (drafts from a capture), and `digest-clerk` and `review-coach` (which hold exactly the grants those two skills need).
## Streaming path

Chat and run endpoints stream the agent run through Server-Sent Events, frame by frame.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API (FastAPI)
  participant R as Agent runtime
  participant M as Model
  B->>A: POST run (fetch stream)
  A->>R: run_stream_events()
  R->>M: streaming request
  M-->>R: token deltas
  R-->>A: events
  A-->>B: SSE frames, unbuffered
```

Never call `run()` or `run_sync()` and then chunk the result, and nothing on the path may buffer. A test proves the first frame arrives before the model finishes. `POST /api/chat/{thread}/stream` is that path. It runs `adapter.run_stream_native()` through a recorder that writes tool steps to the run log, then `transform_stream()` into SSE for the AI SDK `useChat`. The client sends only its newest message; the model history lives in the thread row. The first-frame test is `test_first_frame_reaches_the_client_before_the_model_finishes`.

## Contract between backend and frontend

```
Pydantic models → FastAPI → backend/openapi.json → @hey-api/openapi-ts → frontend/src/api/generated/
```

Both generated artifacts are committed. CI regenerates them and fails on any difference. The frontend only talks to its own origin; the dev server and `vite preview` proxy `/api` to the loopback backend.

## Runtime shape

- One Python process (FastAPI via uvicorn) bound to `127.0.0.1`; one React single-page app.
- No Docker, no cloud service required. The Windows desktop shell (Tauri 2 around a pinned PyInstaller sidecar, [ADR 0010](adr/0010-desktop-shell.md)) starts the same server and points its window at it; macOS and Linux shells are not built yet.
