# Studiolo

A local-first study app for Windows: capture what you read, approve the notes, recall them later.

**[Website](https://pdz1804.github.io/studiolo/)** · **[User guides](https://pdz1804.github.io/studiolo/guide/)** · **[Download](https://github.com/pdz1804/studiolo/releases/latest)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-hero-dark.png">
  <img alt="A Studiolo headline above a screen of the app with sample data." src="docs/assets/readme-hero-light.png">
</picture>

[![A short silent loop of the app with sample data.](docs/assets/tour-loop.gif)](https://pdz1804.github.io/studiolo/#tour)

[Watch the 75-second tour](https://pdz1804.github.io/studiolo/#tour)

## What it is

- **Notes you approve.** Capture a link or take a draft from a coding agent; nothing enters your Library until you accept it. Notes are plain Markdown files.
- **Recall that comes back.** Accepted notes return as questions, further apart as you get them right.
- **A board and agents beside them.** Plan tasks, chat with your notes, and approve the changes agents propose.

Everything runs on your computer and listens on `127.0.0.1` only. No Docker and no database server. What leaves your machine is described in the [data and privacy guide](https://pdz1804.github.io/studiolo/guide/data-and-privacy/).

## Download for Windows

Get `Studiolo_<version>_x64-setup.exe` from the [latest release](https://github.com/pdz1804/studiolo/releases/latest) and run it. It installs for the current user, without administrator rights, and keeps itself up to date from GitHub releases.

The installer is not code-signed yet, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**. Each release publishes a `.sha256` file; [check your download](docs/desktop.md#installer-trust-without-a-certificate).

Then set up a model (a hosted provider's key, or a model on your own computer), capture your first link and accept the draft. Without a model, the Library and the Board still work.

## Guides

The [user guides](https://pdz1804.github.io/studiolo/guide/) are on the website, with search.

- [Install](https://pdz1804.github.io/studiolo/guide/install/) and [first run](https://pdz1804.github.io/studiolo/guide/first-run/)
- [Capture and Inbox](https://pdz1804.github.io/studiolo/guide/capture-and-inbox/), [Recall](https://pdz1804.github.io/studiolo/guide/recall/) and [Library](https://pdz1804.github.io/studiolo/guide/library/)
- [Board](https://pdz1804.github.io/studiolo/guide/board/), [Chat, agents and skills](https://pdz1804.github.io/studiolo/guide/chat-agents-skills/) and [Automations](https://pdz1804.github.io/studiolo/guide/automations/)
- [Troubleshooting](https://pdz1804.github.io/studiolo/guide/troubleshooting/) and [release notes](https://github.com/pdz1804/studiolo/releases)

Every screen and setting is also described in [docs/features.md](docs/features.md).

## Around the app

- **Today, Inbox, Recall, Library, Board, Chat, Agents & skills, Automations and Trash** are in the sidebar.
- **Settings** — Assistant: Models, Memory, Tools. Connect: Coding agents, Browser. This app: Appearance, Usage & budget, Storage & search, About.

## Coding agents

Any agent that speaks MCP or can run a command can search your notes and tasks, propose changes, and send drafts to your Inbox. Changes wait for your approval; a draft becomes a note only if you accept it. Open **Settings > Coding agents** for a ready-to-copy block, or read [docs/mcp.md](docs/mcp.md) for each client and the tool list.

Coding-session lessons are on the same page: paste the block into your agent when you want to keep what you learned. Studiolo captures nothing by itself.

## Develop

To run from source you need [uv](https://docs.astral.sh/uv/), Node 22+, [pnpm](https://pnpm.io/) and [gitleaks](https://github.com/gitleaks/gitleaks#installing):

```bash
pnpm install
uv sync --directory backend
pnpm dev   # API on 127.0.0.1:8000, UI on 127.0.0.1:5173
```

Commands, tests and layout are in [docs/development.md](docs/development.md). Before contributing, read [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), [docs/code-standards.md](docs/code-standards.md) and [docs/system-architecture.md](docs/system-architecture.md).

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

Phu Nguyen — HCMC, VN
