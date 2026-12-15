import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Runs in the `capture-e2e` project (scripted chat model, throwaway data dir). Steps share one
// server and run in order. The data dir comes from the same env the config uses.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-skills-123";
const HOME = process.env.STUDIOLO_E2E_CAPTURE_HOME ?? "";
const SCREENS = process.env.STUDIOLO_SCREENS_DIR;
const ANSWER = "Skill followed: the instructions arrived with SKILL-E2E-MARKER inside.";

async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({ path: join(SCREENS, `${name}.png`), fullPage: true });
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
}

test("a model profile is set up for the scripted model", async ({ page }) => {
  await page.goto("/settings");
  const profiles = page.getByRole("list", { name: "Model profiles" });
  await expect(profiles.getByText("fast")).toBeVisible();
  if (!(await profiles.textContent())?.includes("OpenAI")) {
    // Another spec may set up "fast" between that check and this click: use its own row's button.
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
  }
  await expect(profiles).toContainText("OpenAI · gpt-e2e");
});

test("create a skill, then a folder dropped on disk appears without a restart", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/agents?tab=skills");
  await expect(page.getByRole("button", { name: /^\/weekly-digest/ })).toBeVisible();
  await page.getByRole("button", { name: "New skill" }).click();
  const form = page.getByRole("form", { name: "New skill" });
  await form.getByLabel("Name", { exact: true }).fill("Marker skill");
  await form.getByLabel("When to use it").fill("Proves a skill reaches the model");
  await form
    .getByLabel(/^Instructions/)
    .fill("SKILL-E2E-MARKER: reply that you followed this skill.");
  await form.getByLabel("search.query").check();
  await form.getByRole("button", { name: "Create skill" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Created /marker-skill" })).toBeVisible();
  const panel = page.getByRole("region", { name: "/marker-skill" });
  await expect(panel).toContainText("Yours");
  await expect(panel).toContainText("search.query");
  await shot(page, "skills-1440");
  await expectNoAxeViolations(page);

  // Hot reload: a folder written straight into the vault shows up on its own.
  const folder = join(HOME, "vault", ".studiolo", "skills", "disk-drop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "SKILL.md"),
    "---\nname: disk-drop\ndescription: Dropped in by hand\nallowed_actions: []\n---\n\nHello.\n",
  );
  await expect(page.getByRole("button", { name: /^\/disk-drop/ })).toBeVisible({ timeout: 15_000 });
});

test("/ picks a skill in chat and the model receives its instructions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill("/marker");
  await expect(page.getByRole("option", { name: /\/marker-skill/ })).toBeVisible();
  await box.press("Enter");
  await expect(page.getByText("Using")).toBeVisible();
  await box.fill("Please follow it");
  await box.press("Enter");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER, {
    timeout: 20_000,
  });
  await page.getByRole("button", { name: /^What the agent did/ }).click();
  await expect(page.getByRole("list", { name: "Steps the agent took" })).toContainText(
    "Followed the skill marker-skill",
  );
  await shot(page, "chat-skill-1440");
});

test("create an automation, run it now and see its run recorded", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/automations");
  await expect(page.getByText("No automations yet.")).toBeVisible();
  await page.getByRole("button", { name: "New automation" }).click();
  const form = page.getByRole("form", { name: "New automation" });
  await form.getByLabel("Name", { exact: true }).fill("Marker run");
  await form.getByLabel("Skill", { exact: true }).selectOption("marker-skill");
  await form.getByRole("button", { name: "Create automation" }).click();
  await expect(page.getByRole("status").filter({ hasText: 'Created "Marker run"' })).toBeVisible();

  const panel = page.getByRole("region", { name: "Marker run" });
  await expect(panel).toContainText("Every day at 08:00");
  await expect(panel).toContainText("Never");
  await panel.getByRole("button", { name: "Run now" }).click();
  const runs = panel.getByRole("list", { name: "Runs of this automation" });
  await expect(runs).toContainText("worked", { timeout: 20_000 });
  await expect(runs).toContainText("Skill followed");
  await expect(runs).toContainText("run now");
  await expect(panel).toContainText("Last run");
  await shot(page, "automations-1440");
  await expectNoAxeViolations(page);

  await page.getByRole("switch", { name: "Marker run on or off" }).click();
  await expect(panel).toContainText("Not scheduled");
});

test("deleting a skill and an automation puts them in Trash, and Trash restores them", async ({
  page,
}) => {
  await page.goto("/automations");
  await page.getByRole("button", { name: /^Marker run/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "moved to Trash" })).toBeVisible();
  await page.goto("/agents?tab=skills&skill=disk-drop");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "/disk-drop moved to Trash" }),
  ).toBeVisible();

  await page.goto("/trash");
  await expect(page.getByRole("row", { name: /Marker run/ })).toContainText("Automation");
  await expect(page.getByRole("row", { name: /disk-drop/ })).toContainText("Skill");
  await page.getByRole("button", { name: "Restore Marker run" }).click();
  await page.getByRole("button", { name: "Restore /disk-drop" }).click();
  await expect(page.getByRole("row", { name: /Marker run/ })).toHaveCount(0);

  await page.goto("/automations");
  await expect(page.getByRole("button", { name: /^Marker run/ })).toBeVisible();
  await page.goto("/agents?tab=skills");
  await expect(page.getByRole("button", { name: /^\/disk-drop/ })).toBeVisible();
});

test("a note can be graded for spaced review from the Library reader", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library");
  const id = await page.evaluate(async () => {
    const res = await fetch("/api/actions/library.notes.create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Spaced review note", body: "Remember this one." }),
    });
    return ((await res.json()) as { id: string }).id;
  });
  await page.goto(`/library?note=${id}`);
  const bar = page.getByRole("region", { name: "Spaced review" });
  await expect(bar).toContainText(
    "Not scheduled yet; it is due now. How well did you remember it?",
  );
  await shot(page, "library-recall-1440");
  await expectNoAxeViolations(page);
  await bar.getByRole("button", { name: "Good" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Next review on" })).toBeVisible();
  await expect(bar).toContainText("Next review");
});

test("small screens: skills and automations fit without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [url, name] of [
    ["/agents?tab=skills&skill=weekly-digest", "skills-390"],
    ["/automations", "automations-390"],
  ] as const) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    await shot(page, name);
    expect(overflow).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page);
  }
});
