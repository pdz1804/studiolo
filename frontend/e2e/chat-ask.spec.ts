import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Runs in the `capture-e2e` project: a scripted model stands in for the provider. A question holding
// ASK-BUTTONS-E2E, ASK-BOXES-E2E or ASK-TEXT-E2E makes it stop and ask the owner in that style, then
// say what the owner answered. No real provider is called and no real key is used.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-ask-123";
const SCREENS = process.env.STUDIOLO_SCREENS_DIR;

async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({ path: join(SCREENS, `${name}.png`) });
}

async function ask(page: Page, text: string) {
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill(text);
  await box.press("Enter");
}

async function newChat(page: Page) {
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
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
  }
});

test("the assistant asks with buttons, the owner picks one, and the run carries on with it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 800 });
  await newChat(page);
  await ask(page, "ASK-BUTTONS-E2E write me a summary");

  const card = page.getByRole("region", { name: "Which colour should the summary use?" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Needs your answer")).toBeVisible();
  await expect(card.getByRole("button", { name: "Red" })).toBeVisible();
  // There is always a way to type an answer, and to leave it to the assistant.
  await expect(card.getByLabel("Or write your own answer")).toBeVisible();
  await expect(card.getByRole("button", { name: "You decide" })).toBeVisible();
  // The turn ended waiting: no Stop button, and the message box is held until the answer.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Message" })).toBeDisabled();
  // The reason is written beside the box, and the box points at it.
  const note = page.getByText("Answer the question above to carry on.");
  await expect(note).toBeVisible();
  const describedBy = await page
    .getByRole("combobox", { name: "Message" })
    .getAttribute("aria-describedby");
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
    "Answer the question above to carry on.",
  );
  // At 820 px the card fits inside the window.
  const box = await card.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 820).toBe(true);
  await expectNoAxeViolations(page);
  await shot(page, "ask-buttons-820");

  // It works from the keyboard alone.
  await card.getByRole("button", { name: "Red" }).focus();
  await page.keyboard.press("Tab");
  await expect(card.getByRole("button", { name: "Blue" })).toBeFocused();
  await page.keyboard.press("Enter");
  // The pressed button is gone: the keyboard stays on the line that replaced the card.
  await expect(page.locator(".q-record")).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.textContent)).toContain(
    "You answered: Blue",
  );

  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText('Understood. The owner chose: "Blue".', { timeout: 20_000 });
  await expect(page.getByText("You answered: Blue")).toBeVisible();
  await expect(page.getByRole("button", { name: "Blue", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Message" })).toBeEnabled();
  await expectNoAxeViolations(page);
  await shot(page, "ask-buttons-answered");

  // The thread goes on with a normal message.
  await ask(page, "What does ownership mean?");
  await expect(page.locator(".msg.agent .answer").last()).toContainText("Ownership means", {
    timeout: 25_000,
  });
});

test("a question waiting survives a reload and is still answerable, with a checkbox list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newChat(page);
  await ask(page, "ASK-BOXES-E2E write me a summary");

  const title = "Which topics should it cover?";
  await expect(page.getByRole("region", { name: title })).toBeVisible({ timeout: 20_000 });

  await page.reload();
  const card = page.getByRole("region", { name: title });
  await expect(card).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Message" })).toBeDisabled();
  await expectNoAxeViolations(page);
  await shot(page, "ask-boxes-after-reload");

  // Nothing is chosen yet, so nothing can be sent.
  await expect(card.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await card.getByRole("checkbox", { name: "Ownership" }).check();
  await card.getByRole("checkbox", { name: "Lifetimes" }).check();
  await card.getByLabel("Or write your own answer").fill("and a short example");
  await card.getByRole("button", { name: "Use these 2" }).click();

  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText('The owner chose: "Ownership", "Lifetimes".', {
    timeout: 20_000,
  });
  await expect(answer).toContainText("and a short example");

  // After another reload the question is a one-line record and the box works.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByText("You answered: Ownership, Lifetimes, “and a short example”"),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: title })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Message" })).toBeEnabled();
});

test("an open question takes a typed answer", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newChat(page);
  await ask(page, "ASK-TEXT-E2E write me a summary");

  const card = page.getByRole("region", { name: "What should the summary be called?" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await card.getByLabel("Your answer").fill("Plan B");
  await card.getByLabel("Your answer").press("Enter");

  await expect(page.locator(".msg.agent .answer").last()).toContainText(
    'The owner answered, in their own words: "Plan B".',
    { timeout: 20_000 },
  );
  await expect(page.getByText("You answered: “Plan B”")).toBeVisible();
});

test("the owner can leave the choice to the assistant", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newChat(page);
  await ask(page, "ASK-BUTTONS-E2E write me a summary");
  const card = page.getByRole("region", { name: "Which colour should the summary use?" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: "You decide" }).click();
  await expect(page.locator(".msg.agent .answer").last()).toContainText("you decide", {
    timeout: 20_000,
  });
  await expect(page.getByText("You answered: you decide")).toBeVisible();
});

test("at 1280 px the message log keeps room and the question is in view without scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newChat(page);
  await ask(page, "ASK-BOXES-E2E write me a summary");
  const card = page.getByRole("region", { name: "Which topics should it cover?" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  // The workspace is closed by default here; the conversation gets the room.
  await expect(page.getByRole("complementary", { name: "Workspace" })).toHaveCount(0);
  await expect(card.getByText("Which topics should it cover?")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const log = await page.getByRole("log", { name: "Messages" }).boundingBox();
  expect(log && log.width >= 600).toBe(true);
  await shot(page, "ask-1280");

  // Opened by the owner, the workspace sits beside the log, never under the message box.
  await page.getByRole("button", { name: "Open workspace" }).click();
  const workspace = page.getByRole("complementary", { name: "Workspace" });
  await expect(workspace).toBeVisible();
  const [side, composer] = await Promise.all([
    workspace.boundingBox(),
    page.getByRole("combobox", { name: "Message" }).boundingBox(),
  ]);
  expect(side && composer && side.x >= composer.x + composer.width).toBe(true);
  await expect(card.getByText("Which topics should it cover?")).toBeInViewport({ ratio: 1 });
});
