// Headless proof for coding-session lessons: run the Settings > Coding agents command and paste
// block through a real headless Claude Code session on a temporary data folder, then check that
// exactly one draft landed in Inbox. Needs `uv`, `claude` (signed in) and, on Windows, Git Bash.
// Usage: node --experimental-strip-types scripts/verify-coding-session-lesson.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKEND, ROOT } from "./lib.mjs";

const CLIENTS = join(ROOT, "frontend", "src", "features", "settings", "agent-clients.ts");
const { buildCodingSessionLesson } = await import(pathToFileURL(CLIENTS).href);

function posixShell() {
  if (process.platform !== "win32") return "bash";
  const candidates = [
    process.env.STUDIOLO_BASH,
    "C:\\Program Files\\Git\\bin\\bash.exe",
    "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error("Git Bash not found; set STUDIOLO_BASH to its bash.exe");
  return found;
}

function call(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${result.status}):\n${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
}

const dataDir = mkdtempSync(join(tmpdir(), "studiolo-lesson-home-"));
const workspace = mkdtempSync(join(tmpdir(), "studiolo-lesson-work-"));
const env = { ...process.env, STUDIOLO_HOME: dataDir };
const shell = posixShell();
const lesson = buildCodingSessionLesson({
  command: "uv",
  prefixArgs: ["run", "--project", BACKEND, "studiolo"],
  dataFolder: dataDir,
});
const inputMatch = /--input '(.+)'/.exec(lesson.block);
if (!inputMatch) throw new Error("the block has no draft example");
const example = JSON.parse((inputMatch[1] ?? "").replaceAll("'\\''", "'"));

try {
  console.log(`\nCommand:\n${lesson.command}\n`);
  const tools = JSON.parse(call(shell, [], { env, input: lesson.command }));
  const names = tools.map((tool) => tool.name);
  if (!names.includes("library.draft")) {
    throw new Error("the page command did not list library.draft");
  }
  console.log("The page command listed library.draft.");

  console.log(`\nBlock:\n${lesson.block}\n`);
  const answer = call(
    "claude",
    [
      "-p",
      lesson.block,
      "--allowedTools",
      "Bash",
      "--strict-mcp-config",
      "--output-format",
      "text",
    ],
    { env, cwd: workspace, timeout: 300_000 },
  );
  console.log(`Claude answered:\n${answer.trim()}\n`);

  const listed = call(
    "uv",
    ["run", "--project", BACKEND, "studiolo", "action", "library.review.list", "{}"],
    { env },
  );
  const inbox = JSON.parse(listed);
  if (inbox.total !== 1 || inbox.items.length !== 1) {
    throw new Error(`expected exactly one draft in Inbox, found ${inbox.total}:\n${listed}`);
  }
  const draft = inbox.items[0];
  if (draft.status !== "pending" || !draft.title || !draft.body) {
    throw new Error(`the draft is not a pending lesson:\n${JSON.stringify(draft, null, 2)}`);
  }
  if (draft.title === example.title || draft.body === example.body) {
    throw new Error(`the draft repeated the example text:\n${JSON.stringify(draft, null, 2)}`);
  }
  console.log(
    `OK: one pending draft is in Inbox: "${draft.title}" (${draft.author}, ${draft.writer}).`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
