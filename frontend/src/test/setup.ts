import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { client } from "../api/generated/client.gen";

// Node's Request rejects relative URLs; browsers resolve them against the page origin.
client.setConfig({ baseUrl: "http://localhost" });

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

// findBy* and waitFor wait for mocked requests and renders. The default 1 s fails on a busy
// machine (the pre-push hook runs the backend suite at the same time); a passing test still
// returns as soon as its element appears, so only a real failure waits the full 5 s.
configure({ asyncUtilTimeout: 5000 });
