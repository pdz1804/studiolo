import { expect, test } from "@playwright/test";
import { FIXTURE_TITLE } from "./global-setup";

// Runs only in the `capture-e2e` project: the test-only backend may fetch the loopback fixture page
// and drafts with a scripted model (title below). Everything else is the real app in a real browser.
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
