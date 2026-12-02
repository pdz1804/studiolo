// Shared helpers for the repo scripts. Plain Node so they run the same on Windows and Linux.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BACKEND = resolve(ROOT, "backend");
export const FRONTEND = resolve(ROOT, "frontend");
export const OPENAPI_FILE = resolve(BACKEND, "openapi.json");
export const GENERATED_DIR = resolve(FRONTEND, "src", "api", "generated");

/** Run a command, inheriting stdio. Throws on a non-zero exit so callers fail loudly. */
export function run(command, args, cwd = ROOT) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}`);
  }
}

/** Write backend/openapi.json from the FastAPI app, then regenerate the TS client from it. */
export function exportAndGenerate() {
  run("uv", ["run", "--project", "backend", "studiolo", "export-openapi", OPENAPI_FILE]);
  run("pnpm", ["--dir", "frontend", "generate:api"]);
}
