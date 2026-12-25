# Studiolo

## What it is

A local-first private study. It joins three things that are usually scattered:

- a **Library** of what you learned (Markdown notes in a vault);
- a **Board** of what you must do;
- **agents** (Chat, Agents, Skills, Automations) that help with both.

Every capability is a typed action in one Action Registry. The web UI, the built-in agents, the MCP server and the CLI all call that same registry. Everything runs on your machine and binds to `127.0.0.1` only. Notes are plain Markdown files in a vault folder, so they outlive the app.

Current release: **v0.10.0**, as a Windows desktop app and as source.

## Install

### Windows app

Download `Studiolo_<version>_x64-setup.exe` from the [latest release](https://github.com/pdz1804/studiolo/releases/latest) and run it. It installs for the current user (no admin) into `%LOCALAPPDATA%\Studiolo`, which is also the default data folder on Windows (paths ignore case). Logs are in `%LOCALAPPDATA%\studiolo\logs\`. The app checks for updates at launch and installs a newer signed release without asking.

The installer is not Authenticode-signed yet, so Windows SmartScreen may show "Windows protected your PC": choose **More info → Run anyway**. Each release also publishes `Studiolo_<version>_x64-setup.exe.sha256` next to the installer; compare it with your download using the steps in [docs/desktop.md](docs/desktop.md#installer-trust-without-a-certificate).

### From source

Requirements: [uv](https://docs.astral.sh/uv/), Node 22+, [pnpm](https://pnpm.io/), [gitleaks](https://github.com/gitleaks/gitleaks#installing) (the git hooks scan for secrets). No Docker.

```bash
pnpm install                 # JS deps (includes the frontend workspace) + installs git hooks (lefthook)
uv sync --directory backend  # Python 3.12 env + deps
pnpm dev                     # API on 127.0.0.1:8000, UI on 127.0.0.1:5173
```

`pnpm dev` keeps its data in the git-ignored `.studiolo-dev/` folder unless `STUDIOLO_HOME` is set. Building the Windows desktop app also needs the Rust 1.92 toolchain and MSVC build tools; see [docs/desktop.md](docs/desktop.md).

## What you can do

- **Today** — what to do now and how the week is going. The **Next action** card names one thing, chosen in this order: the oldest pending approval, the earliest overdue task, drafts waiting in Inbox, or notes due for recall; when nothing waits it says so. **This week** shows five goals from `PRODUCT.md`: links kept (10 a week), captures accepted (70%), tasks linked to a note (40%), notes written by an outside agent over MCP or the CLI (20%), and the weekly digest (4 of 4 Sunday slots). A ratio with nothing to divide reads *unknown*, not 0%. The card also shows Notes accepted and Reviews finished. The week strip shows each day of the current Monday-to-Sunday week as a short weekday and day. It leaves out what cannot exist (counts for future days, and drafts waiting or overdue tasks on past days, which have no history; an enabled weekly digest still shows its time on Sunday) and reads *unknown* only where a number is expected but missing. Below are Waiting for you (pending approvals, approve or deny each or several at once), Notes to review (notes due for recall, linking to Recall), Tasks due, Drafts waiting (linking to Inbox) and the weekly digest switch.
- **Inbox** — drafts waiting for you and failed captures. A draft is a note an agent proposed: from a captured link, from the weekly digest, or from an outside agent through `library.draft`. Nothing reaches your Library until you accept it. A draft shows its stored source page beside it, its tags, its recall questions (editable until you accept), and claim checks. A claim is **Verified** only when its quote occurs exactly in the stored page text of the capture; otherwise it is **Flagged**. A draft with no stored page (for example one from an outside agent) has all its claims flagged. No model confidence is shown. Keys: `R` rejects the open draft (this cannot be undone), `E` opens the edit panel (saves nothing), and `A` accepts it with the current title, body, tags and questions, then moves to the next draft. Keys do nothing while you type or a dialog is open. Failed captures sit under **Captures that didn't work** with Retry, Dismiss and Bring back. The Inbox sidebar item shows how many drafts and failed captures wait, and no badge when nothing does. Old `/library?c=review` links open Inbox.
- **Recall** — a study session for notes due for review. Each card shows the note's question first (its title when it has none). Press `Space` to reveal the note, then grade it with `1` Forgot, `2` Hard, `3` Good or `4` Easy. Each button shows the next review date its grade would give, from the app's SM-2 schedule. Grading never edits the note, and the note reader keeps its own recall bar.
- **Library** — notes in your Markdown vault, with collections, tags, search and Trash with restore. Paste a link in the topbar capture field to have the Distiller read the page and draft a note for you to accept or reject in Inbox; failed captures wait there with a Retry. In **Settings > Browser**, drag the **Save to Studiolo** bookmarklet to your bookmarks bar to open Studiolo with the current page's address in the capture field (nothing is captured until you press Capture). If dragging does not work, press **Copy bookmarklet** and paste the copied code as a new bookmark's address. Dragging from the desktop app window into a browser bar has not been tested yet. Installing the desktop app also registers the `studiolo://` link for the same flow; only `http` and `https` addresses up to 2,000 characters are accepted. `studiolo import <folder>` imports a folder of Markdown notes without changing the source folder. Search is keyword (FTS5) by default; in **Settings > Storage & search**, turning on **Search notes by meaning** downloads a local embedding model and searches by meaning too.
- **Board** — a six-column kanban (Inbox, To do, Doing, Review, Done, Blocked) with priorities (must, should, could), due dates, checklists, comments, linked notes and append-only history. Every drag has an `Alt` + arrow key equivalent.
- **Chat** — streamed answers with `@agent` and `/skill` mentions, file attachments, a message queue, citations from your notes, and approval cards for writes. System agents: Studiolo, Librarian, Planner, Distiller, Review Coach and Digest Clerk. System skills: `weekly-digest` and `spaced-review`.
- **Automations** — cron schedules, app events (such as a capture finishing, a review accepted, or a task moving) and vault file changes. They run while Studiolo is open; a missed schedule runs once on start.
- **Approvals** — writes requested by agents (chat, automations, MCP, `studiolo agent`), or influenced by untrusted web content, wait until you approve or reject them in Studiolo or with `studiolo approvals`. Approving runs the held call exactly once.
- **Settings** — three groups: **Assistant** (Models: providers, API keys in the OS keychain per Windows user, the **Who does what** table for profiles `fast`, `deep`, `offline` plus your own, and **Show its thinking in chat**; Memory: remembered facts with search and filters, **Ask before remembering**, and **Forget everything**; Tools, titled Agents & tools: every tool and built-in skill with search, access filters, score sorting and the tool-finder score), **Connect** (Coding agents: ready-to-copy setup blocks for each client, and the coding-session lesson command and copy block; Browser: the **Save to Studiolo** bookmarklet with **Copy bookmarklet**, its three steps, and the capture link format with **Copy format**), and **This app** (Appearance: four themes — Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen — ink colour, fonts, text size, spacing and grid paper with a live preview; Usage & budget: cost and tokens over presets or chosen From and To dates, charts or a table view, CSV for the same range, and a monthly budget in money or tokens with **Allow until the end of the month**; Storage & search: sizes for notes, attachments and the database, **Back up**, and the **Search notes by meaning** switch; About: version, API status, vault folder, search state, action count and links).

## Use Studiolo from a coding agent

Any coding agent that speaks MCP or can run a command can use Studiolo. The installed app is not on
your PATH, so **Settings > Coding agents** shows each client's ready-to-copy block with the full
path of your executable and, when needed, `STUDIOLO_HOME`. Claude Code, Codex and OpenCode were
tested; the other client blocks (Cursor, VS Code, Gemini CLI, Zed, Cline, a generic MCP client and a
generic command-line agent) come from each client's documentation and were not tested here. Agents
that only run commands use `studiolo agent tools` and `studiolo agent call`, which expose the same
tools as the MCP server. Agents can search and read notes, and read or propose board tasks; writes
wait for your approval in Studiolo (or `studiolo approvals approve <id>`), and a draft goes to the
Inbox until you accept it. Per-client setup, the tool list and the CLI limit are in
[docs/mcp.md](docs/mcp.md).

**Coding-session lessons.** **Settings > Coding agents** also has a lesson command and a copy block.
Studiolo captures nothing at the end of a session by itself and never edits your agent's config
files. Run the command once in a POSIX shell (bash or Git Bash) to list the tools Studiolo offers to
agents. When you want a lesson, paste the
block into the agent: it saves one short draft to Inbox and is told to leave out keys, tokens,
passwords and personal data. The draft waits in Inbox until you accept it.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Run backend and frontend together |
| `pnpm check` | Every gate CI runs: ruff format/check, pyright, import-linter, pytest + coverage, tool finder (95%), biome, tsc, vitest, build, OpenAPI drift, release notes |
| `pnpm lint` | Biome over the repository |
| `pnpm e2e` | Playwright journeys against the real backend and a production build |
| `pnpm design-check` | `impeccable detect` on the UI |
| `pnpm export-openapi` | Regenerate `backend/openapi.json` and the TypeScript client |
| `pnpm check:openapi-drift` | Fail if the committed contract differs from the API |
| `pnpm tools:index` | Rebuild the tool-finder index after changing agent tools or system skills |
| `pnpm tools:check` | Check the tool finder's 95% question set |
| `pnpm answers:check` | Check answers from the real model (uses tokens; run before a release that touches agents, tools or instructions) |
| `pnpm check:release-notes` | Fail if the current version has no `docs/releases/v<version>.md` |
| `pnpm desktop:build` | Build the Windows sidecar and NSIS installer |
| `pnpm desktop:dev` | Run the desktop shell against the built sidecar |

The `studiolo` CLI (`uv run --directory backend studiolo ...`, or the bundled server in the installed
app) has: `serve`, `doctor`, `backup`, `reindex [--force]`, `action <name> [json]`,
`capture <url>`, `set-key <provider>`, `mcp [--http --port 8765]`, `agent tools|call`,
`approvals list|approve|reject`, `note add|list|search`, `import <folder>` and `export-openapi`.
Run `studiolo --help` for options; `serve` takes `--port`, `--desktop` and `--model-download`.

## Test

Run `pnpm check` for the complete local check suite and `pnpm e2e` for Playwright journeys.

First e2e run needs the browser: `pnpm --dir frontend exec playwright install chromium`.

## Layout

```
backend/    Python 3.12 (uv): src/studiolo/{contracts,storage,kernel,agents,modules/*,api,mcp,cli}
            and src/studiolo/system/ (system agents, skills, tools.yaml, tool index)
frontend/   React 19 + TypeScript (pnpm): src/{app,features,ui,api}
desktop/    Tauri 2 Windows shell (Rust), installer hooks and build/smoke scripts
scripts/    cross-platform repo scripts (Node): dev, check, OpenAPI export/drift, release notes
.github/    workflows (ci, clear-status, codeql, dependency-review, desktop, release, secret-scan, status,
            status-signal) and dependabot
docs/       ADRs, architecture, decisions, MCP, desktop, releases, specs, code standards, name search
plans/      versioned plans
concept/    design concepts (not shipped)
```

## Contributing

Read [AGENTS.md](AGENTS.md) first: it holds the decisions, the dependency rules and the code standards. Details: [docs/code-standards.md](docs/code-standards.md), [docs/system-architecture.md](docs/system-architecture.md), [docs/architecture/overview.md](docs/architecture/overview.md). Commits follow conventional commits.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

Phu Nguyen — HCMC, VN
