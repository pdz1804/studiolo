import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { client } from "../api/generated/client.gen";

// Node's Request rejects relative URLs; browsers resolve them against the page origin.
client.setConfig({ baseUrl: "http://localhost" });

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(cleanup);
