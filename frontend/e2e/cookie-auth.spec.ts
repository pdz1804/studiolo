import { expect, test } from "@playwright/test";

// `studiolo serve` serves the built UI itself and hands the token over as an HttpOnly cookie, so no
// dev proxy is involved. These tests talk to the backend origin directly.
const BACKEND = `http://127.0.0.1:${process.env.STUDIOLO_API_PORT}`;

test("the index sets an HttpOnly, SameSite=Strict cookie scoped to /api", async ({ request }) => {
  const res = await request.get(`${BACKEND}/`);
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store");
  const cookie = res.headers()["set-cookie"] ?? "";
  expect(cookie).toContain("studiolo_session=");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Path=/api");
  expect(cookie.toLowerCase()).toContain("samesite=strict");
});

test("the cookie alone authenticates actions, and a foreign Origin is still refused", async ({
  request,
}) => {
  await request.get(`${BACKEND}/`); // the cookie jar of this context now holds the session
  const ok = await request.post(`${BACKEND}/api/actions/system.info`, {
    data: {},
    headers: { Origin: BACKEND },
  });
  expect(ok.status()).toBe(200);
  expect((await ok.json()).search_mode).toBe("keyword");

  const noOrigin = await request.post(`${BACKEND}/api/actions/system.info`, { data: {} });
  expect(noOrigin.status()).toBe(403);
  const foreign = await request.post(`${BACKEND}/api/actions/system.info`, {
    data: {},
    headers: { Origin: "http://evil.example" },
  });
  expect(foreign.status()).toBe(403);
});

test("EventSource opens in the browser, and page script cannot read the token", async ({
  page,
}) => {
  await page.goto(`${BACKEND}/`);
  const outcome = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const source = new EventSource("/api/events");
        const done = (value: string) => {
          source.close();
          resolve(value);
        };
        source.onopen = () => done("open");
        source.onerror = () => done("error");
        setTimeout(() => done("timeout"), 8000);
      }),
  );
  expect(outcome).toBe("open");
  expect(await page.evaluate(() => document.cookie)).toBe("");
});
