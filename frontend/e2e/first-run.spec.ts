import { expect, test } from "@playwright/test";

const KEY = "sk-e2e-first-run-123";
const DRAFT_TITLE = "Học tiếng Việt ở Sài Gòn";

// Runs only in the `first-run-e2e` project: its own empty data folder with no key, and the test-only
// backend with the scripted drafting model. The guide alone has to lead to an accepted first note.
test("the guide alone leads a fresh install from no key to an accepted note", async ({ page }) => {
  await page.goto("/library");

  const guide = page.getByRole("region", { name: "Get started" });
  await expect(guide).toBeVisible();
  const keyStep = guide.getByRole("listitem").filter({ hasText: "Set up a model key" });
  const linkStep = guide.getByRole("listitem").filter({ hasText: "Capture your first link" });
  const draftStep = guide.getByRole("listitem").filter({ hasText: "Accept your first draft" });
  await expect(keyStep).toContainText("To do");
  await expect(linkStep).toContainText("To do");
  await expect(draftStep).toContainText("To do");

  // In a narrow window the steps sit side by side, each still with its button.
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 800, height: 860 });
  const tops = await guide
    .getByRole("listitem")
    .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
  expect(tops).toHaveLength(3);
  expect(new Set(tops).size).toBe(1);
  expect((await guide.boundingBox())?.height).toBeLessThan(140);
  await expect(guide.getByRole("link", { name: "Set up a model" })).toBeVisible();
  await expect(guide.getByRole("button", { name: "Focus capture field" })).toBeVisible();
  await expect(guide.getByRole("link", { name: "Open Inbox" })).toBeVisible();
  await expect(guide.getByRole("button", { name: "Skip guide" })).toBeVisible();
  // A 1366px window zoomed to 200% keeps the helper sentences on screen.
  await page.setViewportSize({ width: 683, height: 384 });
  const helper = guide.getByText("Add a provider key or an Ollama model in Settings.");
  expect((await helper.boundingBox())?.width).toBeGreaterThan(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(683);
  await page.setViewportSize(size);

  await guide.getByRole("link", { name: "Set up a model" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  const profiles = page.getByRole("list", { name: "Model profiles" });
  await expect(profiles.getByText("fast")).toBeVisible();
  const fastRow = profiles
    .getByRole("listitem")
    .filter({ has: page.getByText("fast", { exact: true }) });
  await fastRow.getByRole("button", { name: /^(Set up|Edit)$/ }).click();
  const form = page.getByRole("form", { name: "Edit the fast profile" });
  await form.getByLabel("Provider").selectOption("openai");
  await form.getByLabel(/^API key/).fill(KEY);
  await form.getByRole("button", { name: "Load models" }).click();
  await form.getByLabel("Model", { exact: true }).selectOption("gpt-e2e");
  await form.getByRole("button", { name: "Save profile" }).click();
  await expect(profiles).toContainText("OpenAI · gpt-e2e");
  await expect(keyStep).toContainText("Done");

  await guide.getByRole("button", { name: "Focus capture field" }).click();
  const field = page.getByLabel("Link to capture");
  await expect(field).toBeFocused();
  await field.fill(`http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/article`);
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await expect(linkStep).toContainText("Done", { timeout: 30_000 });

  await guide.getByRole("link", { name: "Open Inbox" }).click();
  const review = page.getByRole("region", { name: "Inbox" });
  const draftButton = review.getByRole("button", { name: new RegExp(DRAFT_TITLE) });
  await expect(draftButton).toBeVisible({ timeout: 30_000 });
  await draftButton.click();
  const draft = page.getByRole("region", { name: "Draft" });
  await expect(draft.getByRole("heading", { name: DRAFT_TITLE, level: 2 })).toBeVisible();
  await draft.getByRole("button", { name: "Accept and next (A)" }).click();
  await expect(page.getByRole("status")).toContainText("Accepted as");
  await page.locator(".toast").getByRole("button", { name: "Open", exact: true }).click();

  await page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("button", { name: /All notes/ })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Notes" })
      .getByRole("button", { name: new RegExp(DRAFT_TITLE) })
      .first(),
  ).toBeVisible();
  await expect(guide).toHaveCount(0);
  const state = await page.evaluate(async () => {
    const res = await fetch("/api/actions/settings.first_run.get", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return res.json();
  });
  expect(state).toEqual({ status: "finished" });
});
