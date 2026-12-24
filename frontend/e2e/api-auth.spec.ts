import { expect, test } from "@playwright/test";

const BACKEND = `http://127.0.0.1:${process.env.STUDIOLO_API_PORT}`;

// The real stack: the browser-facing proxy injects the per-launch token, the backend enforces it.
test("an authenticated action works through the proxy", async ({ request }) => {
  const res = await request.post("/api/actions/system.info", { data: {} });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.schema_revision).toMatch(/^\d{4}$/); // the head moves with every migration
  expect(body.search_mode).toMatch(/^(keyword|hybrid)$/);
});

test("the backend rejects a request that bypasses the proxy", async ({ request }) => {
  const res = await request.post(`${BACKEND}/api/actions/system.info`, { data: {} });
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe("unauthorized");
});

test("a foreign Origin is refused", async ({ request }) => {
  const res = await request.post("/api/actions/system.info", {
    data: {},
    headers: { Origin: "http://evil.example" },
  });
  expect(res.status()).toBe(403);
});

test("the event stream opens in the browser through the proxy", async ({ page }) => {
  await page.goto("/");
  const first = await page.evaluate(async () => {
    const controller = new AbortController();
    const res = await fetch("/api/events", { signal: controller.signal });
    const reader = res.body?.getReader();
    const chunk = await reader?.read();
    controller.abort();
    return {
      status: res.status,
      type: res.headers.get("content-type"),
      text: new TextDecoder().decode(chunk?.value),
    };
  });
  expect(first.status).toBe(200);
  expect(first.type).toContain("text/event-stream");
  expect(first.text).toContain("retry:");
});
