// `pnpm check`: every gate that CI runs, in order, stopping at the first failure.
import { run } from "./lib.mjs";

const uv = (...args) => ["uv", ["run", "--directory", "backend", ...args]];
const frontend = (...args) => ["pnpm", ["--dir", "frontend", ...args]];

const STEPS = [
  ["ruff format --check", ...uv("ruff", "format", "--check", ".")],
  ["ruff check", ...uv("ruff", "check", ".")],
  ["pyright (strict)", ...uv("pyright")],
  ["import-linter", ...uv("lint-imports")],
  ["pytest + coverage", ...uv("pytest")],
  ["tool finder (95%)", ...uv("python", "evals/tool_check.py", "check")],
  ["biome check", "pnpm", ["lint"]],
  ["tsc --noEmit", ...frontend("typecheck")],
  ["vitest", ...frontend("test")],
  ["vite build", ...frontend("build")],
  ["openapi drift", "node", ["scripts/check-openapi-drift.mjs"]],
  ["release notes", "node", ["scripts/check-release-notes.mjs"]],
];

for (const [label, command, args] of STEPS) {
  console.log(`\n=== ${label} ===`);
  run(command, args);
}
console.log("\nAll checks passed.");
