import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const BACKEND_PORT = 8000;
// One fresh data dir shared by the backend (writes the token) and vite preview (reads it).
const STUDIOLO_HOME = join(tmpdir(), "studiolo-e2e");
const PREVIEW_PORT = 4173;

// Real stack, no mocks: the actual backend plus the production build served by vite preview,
// which proxies /api to the backend. Servers are always started fresh so a stale process cannot pass the test.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${PREVIEW_PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: `uv run --project ../backend studiolo serve --port ${BACKEND_PORT}`,
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { STUDIOLO_HOME },
    },
    {
      command: `pnpm build && pnpm preview`,
      url: `http://127.0.0.1:${PREVIEW_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { STUDIOLO_HOME },
    },
  ],
});
