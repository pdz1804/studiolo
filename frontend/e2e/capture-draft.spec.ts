import { expect, test } from "@playwright/test";
import { FAIL_ONCE_TITLE, FIXTURE_TITLE } from "./global-setup";

// Runs only in the `capture-e2e` project: the test-only backend may fetch the loopback fixture page
// and drafts with a scripted model (title below). Everything else is the real app in a real browser.
// Both tests share one backend and the first asserts an exact To review count, so they run in order.
test.describe.configure({ mode: "serial" });

const DRAFT_TITLE = "Học tiếng Việt ở Sài Gòn";

test("capture a page, watch it become a draft, accept it into the Library", async ({ page }) => {
  const fixtureUrl = `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/article`;
  await page.goto("/library");

  await page.getByLabel("Link to capture").fill(fixtureUrl);
  await page.getByRole("button", { name: "Capture" }).click();
  await expect(page.getByRole("status")).toContainText("Capturing");

  // Live status: the strip follows the pipeline and ends on "drafted".
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("drafted", { timeout: 30_000 });
  await expect(strip).toContainText(FIXTURE_TITLE);
  await expect(page.getByRole("banner").getByRole("link", { name: /^To review/ })).toContainText(
    "1",
  );

  // The draft waits in To review, marked as untrusted web content, with the run that wrote it.
  await strip.getByRole("link", { name: "Open To review" }).click();
  await page.getByRole("button", { name: new RegExp(DRAFT_TITLE) }).click();
  const draft = page.getByRole("region", { name: "Draft" });
  await expect(draft.getByRole("heading", { name: DRAFT_TITLE, level: 2 })).toBeVisible();
  await expect(draft.getByText("From the web, untrusted")).toBeVisible();
  await expect(draft.getByText(`Source: ${fixtureUrl}`)).toBeVisible();
  await expect(draft.getByText(/succeeded/)).toBeVisible();

  // Nothing is a note until it is accepted.
  await draft.getByRole("button", { name: "Accept note" }).click();
  await expect(page.getByRole("status")).toContainText("Accepted as");
  await page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("button", { name: /All notes/ })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Notes" })
      .getByRole("button", { name: new RegExp(DRAFT_TITLE) }),
  ).toBeVisible();
});

test("a failed draft step shows in To review and Retry turns it into a draft", async ({ page }) => {
  const url = `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/fail-once`;
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill(url);
  await page.getByRole("button", { name: "Capture" }).click();
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("failed", { timeout: 30_000 });

  await page
    .getByRole("banner")
    .getByRole("link", { name: /^To review/ })
    .click();
  const group = page.getByRole("region", { name: /Captures that didn't work/ });
  const row = group.getByRole("listitem");
  await expect(row.getByText("Could not draft")).toBeVisible();
  await expect(row.getByText("The drafting model returned an error.")).toBeVisible();
  await expect(row.getByText("1 attempt")).toBeVisible();
  // Nothing from the provider's raw error reaches the screen.
  await expect(page.getByText("api.internal.test")).toHaveCount(0);

  await row.getByRole("button", { name: /^Retry capture of/ }).click();
  await expect(page.locator(".toast", { hasText: "Trying again (attempt 2)" })).toBeVisible();

  // The second attempt succeeds: the failure leaves the group and a draft appears.
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await expect(
    page.getByRole("region", { name: /Drafts to check/ }).getByRole("button", {
      name: /Học tiếng Việt ở Sài Gòn/,
    }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(strip).toContainText(FAIL_ONCE_TITLE, { timeout: 30_000 });
});

test("a failed fetch shows in To review and Retry fetches the page again", async ({ page }) => {
  // The fixture answers 503 the first time and the article after that.
  const url = `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/flaky`;
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill(url);
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state").first()).toContainText("failed", {
    timeout: 30_000,
  });

  await page
    .getByRole("banner")
    .getByRole("link", { name: /^To review/ })
    .click();
  const group = page.getByRole("region", { name: /Captures that didn't work/ });
  const row = group.getByRole("listitem");
  await expect(row.getByText("Could not fetch")).toBeVisible();
  await expect(row.getByText(/answered with an error \(503\)/)).toBeVisible();

  await row.getByRole("button", { name: /^Retry capture of/ }).click();
  await expect(page.locator(".toast", { hasText: "Trying again (attempt 2)" })).toBeVisible();
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await expect(group.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(
    page.getByRole("region", { name: /Drafts to check/ }).getByRole("button", {
      name: /Học tiếng Việt ở Sài Gòn/,
    }),
  ).toBeVisible({ timeout: 30_000 });
});
