/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

// `pnpm dev` uses 8000; the e2e config points this at its own port so it never meets a dev server.
const API_TARGET = `http://127.0.0.1:${process.env.STUDIOLO_API_PORT ?? "8000"}`;

// Parallel checkouts each pick their own preview port; the default stays 4173.
const PREVIEW_PORT = Number(process.env.STUDIOLO_PREVIEW_PORT ?? 4173);

// The backend mints a token per launch and writes it to <STUDIOLO_HOME>/session.token. The proxy
// is the only place the browser's requests get it: the token never reaches page JavaScript.
// STUDIOLO_HOME is set by `pnpm dev` and by the Playwright config, so backend and proxy agree.
function readToken(): string {
  const home = process.env.STUDIOLO_HOME;
  if (!home) {
    throw new Error(
      "STUDIOLO_HOME is not set; start the stack with `pnpm dev` or set it for both.",
    );
  }
  return readFileSync(join(home, "session.token"), "utf8").trim();
}

const apiProxy: ProxyOptions = {
  target: API_TARGET,
  configure: (proxy) => {
    proxy.on("proxyReq", (proxyReq, _req, res) => {
      try {
        proxyReq.setHeader("Authorization", `Bearer ${readToken()}`);
      } catch (error) {
        // Fail loudly instead of forwarding an unauthenticated request.
        proxyReq.destroy();
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end(`Cannot read the API token: ${(error as Error).message}`);
      }
    });
  },
};

// The browser only talks to its own origin; /api is proxied to the loopback backend.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": apiProxy } },
  preview: { host: "127.0.0.1", port: PREVIEW_PORT, strictPort: true, proxy: { "/api": apiProxy } },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    testTimeout: 15_000, // room for several 5 s Testing Library waits, set in src/test/setup.ts
  },
});
