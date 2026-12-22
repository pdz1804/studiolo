import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Ports are fixed here and shared with the specs through the environment: workers re-evaluate this
// file, so anything random (ports, temp dirs) is created once in the main process with `??=`.
// e2e owns its own ports so a running `studiolo serve` on 8000 never collides.
process.env.STUDIOLO_API_PORT ??= "8765";
process.env.STUDIOLO_CAPTURE_PORT ??= "8767";
process.env.STUDIOLO_FIRST_RUN_PORT ??= "8769";
process.env.STUDIOLO_FIXTURE_PORT ??= "8768";
process.env.STUDIOLO_PREVIEW_PORT ??= "4173";
process.env.STUDIOLO_E2E_HOME ??= mkdtempSync(join(tmpdir(), "studiolo-e2e-"));
process.env.STUDIOLO_E2E_CAPTURE_HOME ??= mkdtempSync(join(tmpdir(), "studiolo-e2e-capture-"));
process.env.STUDIOLO_E2E_FIRST_RUN_HOME ??= mkdtempSync(join(tmpdir(), "studiolo-e2e-first-run-"));

const BACKEND_PORT = Number(process.env.STUDIOLO_API_PORT);
const CAPTURE_PORT = Number(process.env.STUDIOLO_CAPTURE_PORT);
const FIRST_RUN_PORT = Number(process.env.STUDIOLO_FIRST_RUN_PORT);
const STUDIOLO_HOME = process.env.STUDIOLO_E2E_HOME;
const CAPTURE_HOME = process.env.STUDIOLO_E2E_CAPTURE_HOME;
const FIRST_RUN_HOME = process.env.STUDIOLO_E2E_FIRST_RUN_HOME;
const PREVIEW_PORT = Number(process.env.STUDIOLO_PREVIEW_PORT);
const BROWSER_SPECS =
  /(capture-draft|chat-agents|chat-approval|chat-ask|chat-cost|chat-thinking|chat-workspace|memory|message-queue|skills-automations)\.spec\.ts/;
const FIRST_RUN_SPECS = /first-run\.spec\.ts/;
// The capture server serves its own build so it never races the preview server's `vite build`.
const CAPTURE_DIST = resolve("node_modules", ".cache", "studiolo-e2e-capture-dist");
// The first-run server starts on an empty data folder, so it builds the UI for itself too.
const FIRST_RUN_DIST = resolve("node_modules", ".cache", "studiolo-e2e-first-run-dist");

// Throwaway data dirs are removed when the run ends. Only the main process does this: workers load
// this file too and must not delete the dirs while tests still use them.
if (process.env.TEST_WORKER_INDEX === undefined) {
  process.on("exit", () => {
    for (const dir of [STUDIOLO_HOME, CAPTURE_HOME, FIRST_RUN_HOME]) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // A file still held open by a stopping server: the OS temp cleaner takes it later.
      }
    }
  });
}

// Real stack, no mocks. Project `chromium`: the production backend (loopback fetches blocked) plus
// the built UI on vite preview, which proxies /api with the per-launch token. Project `capture-e2e`:
// the test-only server (backend/tests/e2e_server.py) that may fetch a loopback fixture page and drafts
// with a scripted model, serving the UI itself with cookie auth. Servers always start fresh so a
// stale process cannot pass the tests.
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  // All tests share one backend; a browser per core starves it and checks time out at random.
  workers: process.env.CI ? undefined : 3,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A test that needs a second try is a problem to look at, not a pass.
  failOnFlakyTests: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      testIgnore: [BROWSER_SPECS, FIRST_RUN_SPECS],
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PREVIEW_PORT}` },
    },
    {
      name: "capture-e2e",
      testMatch: BROWSER_SPECS,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${CAPTURE_PORT}` },
    },
    {
      name: "first-run-e2e",
      testMatch: FIRST_RUN_SPECS,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${FIRST_RUN_PORT}` },
    },
  ],
  webServer: [
    {
      command: `uv run python -m tests.server_log serve --no-model-download --port ${BACKEND_PORT}`,
      cwd: "../backend",
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { STUDIOLO_HOME, STUDIOLO_UI_PORTS: String(PREVIEW_PORT) },
    },
    {
      command: `pnpm build && pnpm preview`,
      url: `http://127.0.0.1:${PREVIEW_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        STUDIOLO_HOME,
        STUDIOLO_API_PORT: String(BACKEND_PORT),
        STUDIOLO_PREVIEW_PORT: String(PREVIEW_PORT),
      },
    },
    {
      command:
        `pnpm --dir ../frontend exec vite build --outDir "${CAPTURE_DIST}" --emptyOutDir && ` +
        `uv run python -m tests.e2e_server --port ${CAPTURE_PORT} --static-dir "${CAPTURE_DIST}"`,
      cwd: "../backend",
      url: `http://127.0.0.1:${CAPTURE_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { STUDIOLO_HOME: CAPTURE_HOME },
    },
    {
      command:
        `pnpm --dir ../frontend exec vite build --outDir "${FIRST_RUN_DIST}" --emptyOutDir && ` +
        `uv run python -m tests.e2e_server --port ${FIRST_RUN_PORT} --static-dir "${FIRST_RUN_DIST}"`,
      cwd: "../backend",
      url: `http://127.0.0.1:${FIRST_RUN_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { STUDIOLO_HOME: FIRST_RUN_HOME },
    },
  ],
});
