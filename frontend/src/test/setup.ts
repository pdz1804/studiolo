import "@testing-library/jest-dom/vitest";
import { client } from "../api/generated/client.gen";

// Node's Request rejects relative URLs; browsers resolve them against the page origin.
client.setConfig({ baseUrl: "http://localhost" });
