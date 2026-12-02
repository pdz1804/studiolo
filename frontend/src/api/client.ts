// Thin seam over the generated client. Everything else imports from here, never from generated/.
import { getHealth } from "./generated";

export type { HealthResponse } from "./generated";

/** Fetch /api/health; rejects with the transport or HTTP error so Query can surface it. */
export async function fetchHealth() {
  const { data } = await getHealth({ throwOnError: true });
  return data;
}
