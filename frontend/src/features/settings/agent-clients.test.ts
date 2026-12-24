import { describe, expect, it } from "vitest";
import {
  buildAgentClients,
  buildCodingSessionLesson,
  type ConnectInfo,
  TESTED_CLIENT_IDS,
} from "./agent-clients";

class TomlValue {
  private index = 0;
  constructor(
    private readonly text: string,
    private readonly where: string,
  ) {}

  parse(): unknown {
    const value = this.value();
    this.skipSpace();
    const rest = this.text.slice(this.index).trim();
    if (rest && !rest.startsWith("#")) {
      throw new Error(`${this.where}: unexpected text after value: ${rest}`);
    }
    return value;
  }

  private fail(message: string): never {
    throw new Error(`${this.where}: ${message}`);
  }

  private skipSpace(): void {
    while (this.index < this.text.length && /\s/.test(this.text[this.index] ?? "")) {
      this.index += 1;
    }
  }

  private value(): unknown {
    this.skipSpace();
    const char = this.text[this.index];
    if (char === '"') return this.string();
    if (char === "[") return this.array();
    if (char === "{") return this.inlineTable();
    const rest = this.text.slice(this.index);
    if (rest.startsWith("true")) {
      this.index += 4;
      return true;
    }
    if (rest.startsWith("false")) {
      this.index += 5;
      return false;
    }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(rest);
    if (number) {
      this.index += number[0].length;
      return Number(number[0]);
    }
    return this.fail(`expected a TOML value at ${JSON.stringify(rest)}`);
  }

  private string(): string {
    this.index += 1;
    let out = "";
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      this.index += 1;
      if (char === '"') return out;
      if (char === "\n" || char === "\r") this.fail("newline inside a single-line string");
      if (char !== "\\") {
        out += char;
        continue;
      }
      const esc = this.text[this.index];
      this.index += 1;
      const simple: Record<string, string> = {
        b: "\b",
        t: "\t",
        n: "\n",
        f: "\f",
        r: "\r",
        '"': '"',
        "\\": "\\",
      };
      if (esc && esc in simple) {
        out += simple[esc] ?? "";
      } else if (esc === "u" || esc === "U") {
        const length = esc === "u" ? 4 : 8;
        const hex = this.text.slice(this.index, this.index + length);
        if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(hex)) this.fail("bad unicode escape");
        out += String.fromCodePoint(Number.parseInt(hex, 16));
        this.index += length;
      } else {
        this.fail(`unknown escape \\${esc ?? ""}`);
      }
    }
    return this.fail("unterminated string");
  }

  private array(): unknown[] {
    this.index += 1;
    const items: unknown[] = [];
    this.skipSpace();
    if (this.text[this.index] === "]") {
      this.index += 1;
      return items;
    }
    while (this.index < this.text.length) {
      items.push(this.value());
      this.skipSpace();
      const char = this.text[this.index];
      if (char === ",") {
        this.index += 1;
        this.skipSpace();
        if (this.text[this.index] === "]") {
          this.index += 1;
          return items;
        }
        continue;
      }
      if (char === "]") {
        this.index += 1;
        return items;
      }
      this.fail(`expected , or ] in array, found ${JSON.stringify(char ?? "end")}`);
    }
    return this.fail("unterminated array");
  }

  private inlineTable(): Record<string, unknown> {
    this.index += 1;
    const table: Record<string, unknown> = {};
    this.skipSpace();
    if (this.text[this.index] === "}") {
      this.index += 1;
      return table;
    }
    while (this.index < this.text.length) {
      const keyMatch = /^[A-Za-z0-9_-]+/.exec(this.text.slice(this.index));
      if (!keyMatch) this.fail("expected a key in inline table");
      const key = keyMatch[0];
      this.index += key.length;
      this.skipSpace();
      if (this.text[this.index] !== "=") this.fail("expected = in inline table");
      this.index += 1;
      if (Object.hasOwn(table, key)) this.fail(`duplicate key ${key}`);
      table[key] = this.value();
      this.skipSpace();
      const char = this.text[this.index];
      if (char === ",") {
        this.index += 1;
        this.skipSpace();
        continue;
      }
      if (char === "}") {
        this.index += 1;
        return table;
      }
      this.fail(`expected , or } in inline table, found ${JSON.stringify(char ?? "end")}`);
    }
    return this.fail("unterminated inline table");
  }
}

function parseToml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let current = root;
  const lines = text.split(/\r?\n/);
  for (const [lineIndex, raw] of lines.entries()) {
    const where = `line ${lineIndex + 1}`;
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      if (!line.endsWith("]") || line.startsWith("[[")) {
        throw new Error(`${where}: unsupported table header ${line}`);
      }
      const parts = line
        .slice(1, -1)
        .split(".")
        .map((part) => part.trim());
      if (parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
        throw new Error(`${where}: unsupported table header ${line}`);
      }
      let target = root;
      for (const part of parts) {
        const next = target[part] ?? {};
        if (typeof next !== "object" || next === null || Array.isArray(next)) {
          throw new Error(`${where}: table ${part} is not a table`);
        }
        target[part] = next;
        target = next as Record<string, unknown>;
      }
      current = target;
      continue;
    }
    const equals = line.indexOf("=");
    if (equals < 1) throw new Error(`${where}: expected key = value`);
    const key = line.slice(0, equals).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`${where}: bad key ${key}`);
    if (Object.hasOwn(current, key)) throw new Error(`${where}: duplicate key ${key}`);
    current[key] = new TomlValue(line.slice(equals + 1).trim(), where).parse();
  }
  return root;
}

function allStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(allStrings);
  }
  return [];
}

const INSTALLED: ConnectInfo = {
  command: "C:\\Program Files\\Studiolo\\studiolo.exe",
  prefixArgs: [],
  dataFolder: "D:\\Study Data",
};

const SOURCE: ConnectInfo = {
  command: "uv",
  prefixArgs: ["run", "--project", "D:\\work\\studiolo\\backend", "studiolo"],
};

describe("buildAgentClients", () => {
  it("covers the clients, with a documentation address and date on every entry", () => {
    const entries = buildAgentClients(INSTALLED);
    const names = entries.map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Claude Code",
        "Codex",
        "OpenCode",
        "Cursor",
        "VS Code (GitHub Copilot)",
        "Gemini CLI",
        "Zed",
        "Cline",
        "Generic MCP client",
        "Generic command line agent",
      ]),
    );
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    for (const entry of entries) {
      expect(entry.docsUrl, entry.name).toMatch(/^https:\/\//);
      expect(entry.readOn, entry.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.configFile.trim(), entry.name).not.toBe("");
    }
  });

  it("marks only Claude Code, Codex and OpenCode as tested", () => {
    const entries = buildAgentClients(INSTALLED);
    const tested = entries.filter((entry) => entry.tested).map((entry) => entry.name);
    expect(tested.sort()).toEqual(["Claude Code", "Codex", "OpenCode"]);
    expect(new Set(entries.filter((entry) => entry.tested).map((entry) => entry.id))).toEqual(
      TESTED_CLIENT_IDS,
    );
    for (const entry of entries.filter((item) => !item.tested)) {
      expect(entry.testedNote, entry.name).toContain("not tested here");
    }
    const copilot = entries.find((entry) => entry.id === "vscode-copilot");
    expect(copilot?.testedNote).toBe(
      "From the VS Code (GitHub Copilot) documentation, not tested here",
    );
  });

  it("parses every JSON and TOML block and keeps the installed command in each", () => {
    for (const entry of buildAgentClients(INSTALLED)) {
      if (entry.format === "json") {
        const parsed: unknown = JSON.parse(entry.block);
        const strings = allStrings(parsed);
        expect(strings, entry.name).toContain(INSTALLED.command);
        expect(strings, entry.name).toContain("mcp");
        expect(strings, entry.name).toContain(INSTALLED.dataFolder);
      } else if (entry.format === "toml") {
        const parsed = parseToml(entry.block);
        const strings = allStrings(parsed);
        expect(strings, entry.name).toContain(INSTALLED.command);
        expect(strings, entry.name).toContain("mcp");
        expect(strings, entry.name).toContain(INSTALLED.dataFolder);
        const server = (parsed.mcp_servers as Record<string, Record<string, unknown>>).studiolo;
        expect(server?.command).toBe(INSTALLED.command);
        expect(server?.args).toEqual(["mcp"]);
      } else {
        expect(entry.block, entry.name).toContain(INSTALLED.command);
        expect(entry.block, entry.name).toContain("`studiolo agent`");
      }
    }
  });

  it("keeps the source command and its arguments in each block", () => {
    for (const entry of buildAgentClients(SOURCE)) {
      const strings =
        entry.format === "json"
          ? allStrings(JSON.parse(entry.block))
          : entry.format === "toml"
            ? allStrings(parseToml(entry.block))
            : [];
      if (entry.format === "shell") {
        expect(entry.block, entry.name).toContain(
          `${SOURCE.command} run --project 'D:\\work\\studiolo\\backend' studiolo agent tools`,
        );
        expect(entry.block, entry.name).not.toContain("--project D:\\work\\studiolo\\backend");
      } else {
        expect(strings, entry.name).toContain(SOURCE.command);
        for (const arg of SOURCE.prefixArgs ?? []) {
          expect(strings, entry.name).toContain(arg);
        }
        expect(strings, entry.name).toContain("mcp");
      }
      expect(entry.block, entry.name).not.toContain(INSTALLED.command);
      expect(entry.block, entry.name).not.toContain("STUDIOLO_HOME");
    }
  });

  it("quotes shell paths that contain spaces or backslashes", () => {
    const installed = buildAgentClients(INSTALLED).find((entry) => entry.format === "shell");
    expect(installed?.block).toContain(
      "STUDIOLO_HOME='D:\\Study Data' 'C:\\Program Files\\Studiolo\\studiolo.exe' agent tools",
    );
    const source = buildAgentClients(SOURCE).find((entry) => entry.format === "shell");
    expect(source?.block).toContain("'D:\\work\\studiolo\\backend'");
  });

  it("labels the generic command line entry as a POSIX shell", () => {
    const entry = buildAgentClients(INSTALLED).find((item) => item.id === "generic-cli");
    expect(entry?.configFile).toContain("POSIX shell (bash or Git Bash)");
    expect(entry?.check).toContain("POSIX shell (bash or Git Bash)");
    expect(entry?.block).toContain("POSIX shell such as bash or Git Bash");
  });

  it("rejects malformed TOML blocks in the parser the tests rely on", () => {
    expect(() => parseToml('[mcp_servers.studiolo]\ncommand = "unterminated')).toThrow();
    expect(() => parseToml("args = [1, 2")).toThrow();
    expect(() => parseToml("[a.b]\nx = 1\nx = 2")).toThrow();
  });
});

describe("buildCodingSessionLesson", () => {
  it("gives one command the owner runs with the full install path and data folder", () => {
    const lesson = buildCodingSessionLesson(INSTALLED);
    expect(lesson.command).toBe(
      "STUDIOLO_HOME='D:\\Study Data' 'C:\\Program Files\\Studiolo\\studiolo.exe' agent tools",
    );
  });

  it("gives a block that uses the library.draft path and leaves out secrets", () => {
    const lesson = buildCodingSessionLesson(INSTALLED);
    expect(lesson.block).toContain("call the MCP tool `library.draft`");
    expect(lesson.block).not.toContain("library_draft");
    expect(lesson.block).toContain(
      "STUDIOLO_HOME='D:\\Study Data' 'C:\\Program Files\\Studiolo\\studiolo.exe' " +
        "agent call library.draft --input '",
    );
    expect(lesson.block).toContain('"title":');
    expect(lesson.block).toContain('"body":');
    expect(lesson.block).toContain('"tags":');
    for (const word of ["keys", "tokens", "passwords", "personal data"]) {
      expect(lesson.block, word).toContain(word);
    }
    expect(lesson.block).toContain("no automatic end-of-session capture");
  });

  it("uses the source checkout command without a data folder when it is the default", () => {
    const lesson = buildCodingSessionLesson(SOURCE);
    expect(lesson.command).toBe(
      "uv run --project 'D:\\work\\studiolo\\backend' studiolo agent tools",
    );
    expect(lesson.block).toContain(
      "uv run --project 'D:\\work\\studiolo\\backend' studiolo agent call library.draft",
    );
    expect(lesson.block).not.toContain("STUDIOLO_HOME");
    expect(lesson.block).not.toContain(INSTALLED.command);
  });

  it("quotes a draft example that is valid JSON", () => {
    const lesson = buildCodingSessionLesson(SOURCE);
    const match = /--input '(.+)'/.exec(lesson.block);
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match?.[1] ?? "");
    expect(parsed).toEqual({
      title: "Short specific lesson title",
      body: "What I learned, what went wrong, and why it matters (Markdown).",
      tags: ["lesson"],
    });
  });
});
