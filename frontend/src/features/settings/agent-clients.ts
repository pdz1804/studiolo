/** Ready-to-copy setup for coding agent clients, from each client's current documentation. */

export type ClientFormat = "json" | "toml" | "shell";

export type ConnectInfo = {
  /** Starts Studiolo: the installed executable path, or "uv" for a source checkout. */
  command: string;
  /** Arguments before the subcommand; a source checkout has run, --project, path, studiolo. */
  prefixArgs?: readonly string[];
  /** Data folder when it is not the default, passed as STUDIOLO_HOME. */
  dataFolder?: string | null;
};

export type AgentClient = {
  id: string;
  name: string;
  /** Where the block goes, or the settings page that takes it. */
  configFile: string;
  /** The text to paste: a config file block or shell commands. */
  block: string;
  format: ClientFormat;
  /** Documentation page the block was read from. */
  docsUrl: string;
  /** The day the documentation page was read (ISO date). */
  readOn: string;
  tested: boolean;
  /** Line shown beside the tested mark. */
  testedNote: string;
  /** How to check that the client connected. */
  check: string;
};

export type CodingSessionLesson = {
  /** One command the owner runs in a terminal before a session. */
  command: string;
  /** The text the owner pastes into their coding agent at the end of a session. */
  block: string;
};

const LESSON_DRAFT_EXAMPLE = JSON.stringify({
  title: "Short specific lesson title",
  body: "What I learned, what went wrong, and why it matters (Markdown).",
  tags: ["lesson"],
});

const READ_ON = "2026-12-22";
const STUDIOLO_HOME = "STUDIOLO_HOME";

function mcpArgv(connect: ConnectInfo): string[] {
  return [connect.command, ...(connect.prefixArgs ?? []), "mcp"];
}

function envEntries(connect: ConnectInfo, key: string): Record<string, string> {
  return connect.dataFolder ? { [key]: connect.dataFolder } : {};
}

function jsonBlock(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function tomlString(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function codexBlock(connect: ConnectInfo): string {
  const [command, ...args] = mcpArgv(connect);
  const lines = [
    "[mcp_servers.studiolo]",
    `command = ${tomlString(command ?? "")}`,
    `args = [${args.map(tomlString).join(", ")}]`,
  ];
  if (connect.dataFolder) {
    lines.push(
      "",
      "[mcp_servers.studiolo.env]",
      `${STUDIOLO_HOME} = ${tomlString(connect.dataFolder)}`,
    );
  }
  return lines.join("\n");
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

function studioloCommand(connect: ConnectInfo): string {
  return [
    ...(connect.dataFolder ? [`${STUDIOLO_HOME}=${shellQuote(connect.dataFolder)}`] : []),
    shellQuote(connect.command),
    ...(connect.prefixArgs ?? []).map(shellQuote),
  ].join(" ");
}

function cliBlock(connect: ConnectInfo): string {
  const command = studioloCommand(connect);
  return [
    "# Run these commands in a POSIX shell such as bash or Git Bash.",
    "# Use only `studiolo agent` from this agent; every write waits for your approval in Studiolo.",
    `${command} agent tools`,
    `${command} agent call library.notes.create --input '{"title": "..."}'`,
  ].join("\n");
}

/** The command to check before a session and the block to paste into the coding agent. */
export function buildCodingSessionLesson(connect: ConnectInfo): CodingSessionLesson {
  const command = studioloCommand(connect);
  const draft = `${command} agent call library.draft --input ${shellQuote(LESSON_DRAFT_EXAMPLE)}`;
  return {
    command: `${command} agent tools`,
    block: [
      "Save one lesson draft to my Studiolo Inbox now, using Studiolo's `library.draft` path.",
      "If the Studiolo MCP server is connected, call the MCP tool `library.draft`; otherwise run",
      "this command in a shell:",
      `  ${draft}`,
      "",
      "Use a short, specific title, a Markdown body with what I learned in this coding session",
      "and why it matters, and 2-5 lowercase tags.",
      "Leave out secrets: no keys, tokens, passwords, credentials or personal data.",
      "There is no automatic end-of-session capture; the draft waits in Inbox until I accept it.",
    ].join("\n"),
  };
}

function blockFor(
  kind:
    | "claude"
    | "codex"
    | "opencode"
    | "cursor"
    | "copilot"
    | "gemini"
    | "zed"
    | "cline"
    | "mcp"
    | "cli",
  connect: ConnectInfo,
): string {
  switch (kind) {
    case "claude": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
          },
        },
      });
    }
    case "codex":
      return codexBlock(connect);
    case "opencode": {
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        $schema: "https://opencode.ai/config.json",
        mcp: {
          servers: {
            studiolo: {
              type: "local",
              command: mcpArgv(connect),
              ...(connect.dataFolder ? { environment: env } : {}),
            },
          },
        },
      });
    }
    case "cursor": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            type: "stdio",
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
          },
        },
      });
    }
    case "copilot": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            type: "stdio",
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
            tools: ["*"],
          },
        },
      });
    }
    case "gemini": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
          },
        },
      });
    }
    case "zed": {
      const [command, ...args] = mcpArgv(connect);
      return jsonBlock({
        context_servers: {
          studiolo: {
            command,
            args,
            env: envEntries(connect, STUDIOLO_HOME),
          },
        },
      });
    }
    case "cline": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
            disabled: false,
            autoApprove: [],
          },
        },
      });
    }
    case "mcp": {
      const [command, ...args] = mcpArgv(connect);
      const env = envEntries(connect, STUDIOLO_HOME);
      return jsonBlock({
        mcpServers: {
          studiolo: {
            command,
            args,
            ...(connect.dataFolder ? { env } : {}),
          },
        },
      });
    }
    case "cli":
      return cliBlock(connect);
  }
}

function client(
  base: Omit<AgentClient, "block" | "readOn" | "testedNote" | "format"> & {
    kind:
      | "claude"
      | "codex"
      | "opencode"
      | "cursor"
      | "copilot"
      | "gemini"
      | "zed"
      | "cline"
      | "mcp"
      | "cli";
    format: ClientFormat;
  },
  connect: ConnectInfo,
): AgentClient {
  const { kind, ...entry } = base;
  return {
    ...entry,
    block: blockFor(kind, connect),
    readOn: READ_ON,
    testedNote: entry.tested
      ? "Tested on this machine"
      : `From the ${entry.name} documentation, not tested here`,
  };
}

/** The catalogue for one installation's connect info. */
export function buildAgentClients(connect: ConnectInfo): AgentClient[] {
  return [
    client(
      {
        id: "claude-code",
        kind: "claude",
        name: "Claude Code",
        format: "json",
        configFile: "`.mcp.json` at your project root (or `~/.claude.json`)",
        docsUrl: "https://code.claude.com/docs/en/mcp",
        tested: true,
        check:
          "Run `claude mcp list` or `/mcp` in Claude Code; `studiolo` should show as connected.",
      },
      connect,
    ),
    client(
      {
        id: "codex",
        kind: "codex",
        name: "Codex",
        format: "toml",
        configFile: "`~/.codex/config.toml` (or `.codex/config.toml` in a trusted project)",
        docsUrl: "https://developers.openai.com/codex/mcp/",
        tested: true,
        check: "Start a Codex session and ask it to call `search.query`.",
      },
      connect,
    ),
    client(
      {
        id: "opencode",
        kind: "opencode",
        name: "OpenCode",
        format: "json",
        configFile: "`opencode.json` in your project (or `~/.config/opencode/opencode.json`)",
        docsUrl: "https://opencode.ai/docs/mcp-servers/",
        tested: true,
        check: "Run `opencode mcp list`; `studiolo` should show as connected.",
      },
      connect,
    ),
    client(
      {
        id: "cursor",
        kind: "cursor",
        name: "Cursor",
        format: "json",
        configFile: "`~/.cursor/mcp.json` or `.cursor/mcp.json` in your project",
        docsUrl: "https://cursor.com/docs/context/mcp",
        tested: false,
        check: "Open Customize > MCP and check that `studiolo` is active.",
      },
      connect,
    ),
    client(
      {
        id: "vscode-copilot",
        kind: "copilot",
        name: "VS Code (GitHub Copilot)",
        format: "json",
        configFile:
          "`.mcp.json` at your workspace root (or `~/.copilot/mcp-config.json` for all workspaces)",
        docsUrl: "https://code.visualstudio.com/docs/agent-customization/mcp-servers",
        tested: false,
        check: "Run Chat: Open Customizations > MCP Servers and check that `studiolo` starts.",
      },
      connect,
    ),
    client(
      {
        id: "gemini-cli",
        kind: "gemini",
        name: "Gemini CLI",
        format: "json",
        configFile: "`~/.gemini/settings.json` in the `mcpServers` object",
        docsUrl: "https://geminicli.com/docs/tools/mcp-server/",
        tested: false,
        check: "Run `/mcp` in Gemini CLI; `studiolo` should show as connected.",
      },
      connect,
    ),
    client(
      {
        id: "zed",
        kind: "zed",
        name: "Zed",
        format: "json",
        configFile: "Zed `settings.json` in the `context_servers` object (zed: open settings file)",
        docsUrl: "https://zed.dev/docs/ai/mcp",
        tested: false,
        check: "Open Settings > AI > MCP Servers; the dot beside `studiolo` should be green.",
      },
      connect,
    ),
    client(
      {
        id: "cline",
        kind: "cline",
        name: "Cline",
        format: "json",
        configFile:
          "`~/.cline/data/settings/cline_mcp_settings.json` (or Configure MCP Servers in the extension)",
        docsUrl: "https://docs.cline.bot/mcp/mcp-overview",
        tested: false,
        check: "Open MCP Servers in Cline and check that the `studiolo` tools appear.",
      },
      connect,
    ),
    client(
      {
        id: "generic-mcp",
        kind: "mcp",
        name: "Generic MCP client",
        format: "json",
        configFile: "Your client's MCP configuration file",
        docsUrl: "https://modelcontextprotocol.io/docs/getting-started/intro",
        tested: false,
        check: "Restart the client and check that it lists the `studiolo` tools.",
      },
      connect,
    ),
    client(
      {
        id: "generic-cli",
        kind: "cli",
        name: "Generic command line agent",
        format: "shell",
        configFile:
          "The agent's instructions, or a POSIX shell (bash or Git Bash) in its workspace",
        docsUrl: "https://github.com/pdz1804/studiolo/blob/main/docs/mcp.md",
        tested: false,
        check:
          "Run the first command in a POSIX shell (bash or Git Bash); it should list the same tools as the MCP server.",
      },
      connect,
    ),
  ];
}

export const TESTED_CLIENT_IDS: ReadonlySet<string> = new Set(["claude-code", "codex", "opencode"]);
