// `pnpm dev`: backend on 127.0.0.1:8000 and the Vite dev server on 127.0.0.1:5173 (proxies /api).
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

// Backend and the Vite proxy must agree on the data dir (the proxy reads the API token from it).
// Dev data lives in a git-ignored folder unless the caller chose one.
const env = {
  ...process.env,
  STUDIOLO_HOME: process.env.STUDIOLO_HOME ?? join(ROOT, ".studiolo-dev"),
};

const shell = process.platform === "win32";
const procs = [
  spawn("uv", ["run", "--project", "backend", "studiolo", "serve", "--port", "8000"], {
    cwd: ROOT,
    env,
    stdio: "inherit",
    shell,
  }),
  spawn("pnpm", ["--dir", "frontend", "dev"], { cwd: ROOT, env, stdio: "inherit", shell }),
];

function stopAll() {
  for (const proc of procs) proc.kill();
}
for (const proc of procs) {
  proc.on("exit", (code) => {
    stopAll();
    process.exit(code ?? 0);
  });
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
