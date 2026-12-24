# Product

<!-- impeccable:product-schema 1 -->

> Source: inferred from the Codex-reviewed PRD at `plans/261202-1112-studiolo-local-knowledge-agent-workspace/prd.md` (2026-12-02). The owner delegated judgement calls instead of sitting an interview, so every fact here comes from that brief. Items marked *(inferred)* go beyond its literal text.

## Platform

Windows desktop app (Tauri 2) and local web app in the browser.

## Stack

Python 3.12 backend (FastAPI, pydantic-ai) bound to 127.0.0.1, a React 19 + TypeScript + Vite web UI over a generated OpenAPI client, and a CLI and MCP server over the same Action Registry. Storage is a SQLite file plus a Markdown vault folder. The Windows desktop shell is Tauri 2 around a pinned PyInstaller sidecar of the same server (ADR 0002, ADR 0004, ADR 0010). The CLI, MCP server, `studiolo agent`, and the Windows desktop app are implemented.

## Users

- **Primary: a learner-engineer** (the owner, an AI engineer in Ho Chi Minh City). Reads a lot of technical material through the day, often by handing links to coding agents. Needs to keep what was learned, come back to it, and turn it into tasks. Works on a Windows desktop with a large monitor, in long focused sessions *(inferred)*.
- **Coding agents** (any agent that speaks MCP or can run a command: Claude Code, Codex, OpenCode, Cursor and others). Read and write notes and tasks through MCP and the CLI, never through the UI.
- **Contributors** after the MIT release. Add modules, skills and automations without touching the core.

## Product Purpose

Studiolo is one local place for three things that are usually scattered: what you learned (Library), what you must do (Board), and the agents that help with both (Chat, Agents, Skills, Automations). Success after 4 weeks of personal use:
- 10 or more captures per week;
- 70% of captures end in an accepted note;
- 40% of tasks are linked to a note;
- 20% of new notes are written by agents over MCP or the CLI;
- the weekly digest runs 4 out of 4 times.

## Positioning

Every capability is a typed action in one Action Registry. The UI, the built-in agents, MCP and the CLI all call that same registry, so a coding agent can add a note or move a card exactly as the user does. Notes are plain Markdown files, so they outlive the app. It is local-first with zero infrastructure: no Docker and no database servers.

## Operating Context

- The usual loop: paste a link → a Distill agent drafts a note from an untrusted snapshot → the user reviews it in the Review inbox and accepts → the note becomes a file in the vault → tasks get linked to it → chat answers questions with citations.
- Agent runs are visible step by step. Writes stop at an Approval Gate, and a write influenced by untrusted web content always asks the user.
- Automations (cron, app event, file change) run while the app is open. A missed schedule runs once on start.
- The vault folder may also be opened in Obsidian or tracked in git outside the app.

## Capabilities and Constraints

- **Modules:** Library, Capture, Board, Chat, Agents, Skills, Automations, Search, Settings (backend module folders: `library`, `capture`, `board`, `chat`, `skills`, `automations`, `settings`; search actions live in Library and Settings).
- **Surfaces:** Today, Library, Board, Chat, Agents & skills, Automations, Trash and Settings in the UI; MCP and `studiolo agent` for coding agents; the `studiolo` CLI for scripts.
- **Board columns:** Inbox, To do, Doing, Review, Done, plus Blocked. Priority classes are must, should and could. The kanban must be fully operable by keyboard.
- **Terminology:** note, collection, tag, capture, draft, source snapshot, task, card, run, step, approval, skill, automation, Model Profile.
- **Constraints:**
  - loopback only;
  - no telemetry by default;
  - keyword search always works; optional search by meaning and a local Ollama provider work offline, and without a model chat is unavailable while the Library and Board still work;
  - WCAG 2.2 AA.
- **Undecided:**
  - multi-device sync (post-v1);
  - trademark clearance for the name (a dated free search is recorded in `docs/name-search.md`; no legal clearance yet);
  - macOS and Linux desktop shells (the Windows shell only is built today).

## Brand Commitments

- The name **Studiolo** (a Renaissance scholar's private study) is the only brand word. Components are named by function. Vendors appear only in binding tables.
- Credit line on shown deliverables: "Phu Nguyen — HCMC, VN".
- License: MIT (ADR 0009), with `LICENSE` and `THIRD_PARTY_NOTICES.md`.

## Evidence on Hand

- The PRD, its artifact and the running app (v0.8.0), with no real usage data yet. Any notes, tasks or runs shown in mock-ups or the concept build `concept/studiolo-app.html` are clearly sample content.
- No logo, screenshots, testimonials or usage metrics exist. None may be invented.

## Product Principles

1. **One registry, many hands.** Anything the user can do, an authorised agent can do through the same action. Exposure is always explicit.
2. **The user stays the author.** Agents draft and the user accepts. Tainted writes always ask.
3. **Files outlive apps.** Knowledge is plain Markdown that the user owns.
4. **Zero infrastructure.** If it needs Docker, it doesn't ship.
5. **Show the work.** Every agent run is inspectable and replayable.

## Accessibility & Inclusion

WCAG 2.2 AA. Every drag interaction has a keyboard equivalent. Respect reduced motion. Vietnamese and English text must render correctly, including full diacritics *(inferred from the owner's locale)*.
