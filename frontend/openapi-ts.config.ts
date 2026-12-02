import { defineConfig } from "@hey-api/openapi-ts";

// The client is generated from the backend OpenAPI document and committed.
export default defineConfig({
  input: "../backend/openapi.json",
  output: { path: "src/api/generated", postProcess: [] },
  plugins: ["@hey-api/client-fetch", "@hey-api/typescript", "@hey-api/sdk"],
});
