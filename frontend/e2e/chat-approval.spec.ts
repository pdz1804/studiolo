import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Runs in the `capture-e2e` project: a scripted model stands in for the provider. An agent whose
// instructions hold BOARD-PROPOSER-E2E proposes a Board change when a question holds
// PROPOSE-UPDATE-E2E:<title> or PROPOSE-CREATE-E2E; the gate holds it, and the chat shows a card.
// No real provider is called and no real key is used.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-card-123";
const SCREENS = process.env.STUDIOLO_SCREENS_DIR;
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const OLD_TEXT = "Read chapter 1 of the outline.";

async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({ path: join(SCREENS, `${name}.png`) });
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
}

/** Same-origin call, so the session cookie and the Origin header come with it. */
// biome-ignore lint/suspicious/noExplicitAny: the body and the reply are whatever the action says
async function act(page: Page, action: string, body: unknown): Promise<any> {
  return page.evaluate(
    async ([name, payload]) => {
      const res = await fetch(`/api/actions/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return { status: res.status, body: await res.json() };
    },
    [action, body] as const,
  );
}

async function makeTask(page: Page, title: string, description = OLD_TEXT) {
  await page.goto("/board"); // a page of this app, so the call below carries the session
  const made = await act(page, "board.tasks.create", {
    title,
    description,
    column: "todo",
  });
  expect(made.status).toBe(200);
  return made.body as { id: string; version: number };
}

async function taskNow(page: Page, id: string) {
  return (await act(page, "board.tasks.get", { id })).body as {
    title: string;
    description: string;
    priority: string;
    version: number;
    history: { kind: string }[];
  };
}

async function newChatWithProposer(page: Page) {
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill("@board");
  await page.getByRole("option", { name: /Board proposer/ }).click();
  await expect(page.getByText("Answers from")).toContainText("Board proposer");
}

async function ask(page: Page, text: string) {
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill(text);
  await box.press("Enter");
}

const changeCard = (page: Page) =>
  page.getByRole("region", { name: /^Change T-\d+: .*description\?$/ });

test("a model profile and an agent that proposes Board changes are set up", async ({ page }) => {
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

  await page.goto("/agents");
  await page.getByRole("button", { name: "New agent" }).click();
  const builder = page.getByRole("form", { name: "New agent" });
  await builder.getByLabel("Name", { exact: true }).fill("Board proposer");
  await builder.getByLabel("Instructions").fill("BOARD-PROPOSER-E2E Propose board changes.");
  for (const action of ["board.tasks.list", "board.tasks.update", "board.tasks.create"]) {
    await builder.getByLabel(action).check();
  }
  await builder.getByRole("button", { name: "Create agent" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Created @board-proposer" }),
  ).toBeVisible();
});

test("the card shows before and after in the chat, and Approve applies it once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Outline ${unique()}`;
  const task = await makeTask(page, title);
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);

  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Needs your OK")).toBeVisible();
  await expect(card).toContainText(title);
  // The words that go are struck, the words that arrive are marked, and both are named in text.
  const description = card.locator(".chg-row", { hasText: "Description" });
  await expect(description.locator("del", { hasText: "chapter" })).toBeVisible();
  await expect(description.locator("ins", { hasText: "chapters" })).toBeVisible();
  await expect(description.getByText("removed:").first()).toBeAttached();
  await expect(description.getByText("added:").first()).toBeAttached();
  const priority = card.locator(".chg-row", { hasText: "Priority" });
  await expect(priority).toContainText("Should");
  await expect(priority).toContainText("Must");
  // The held write has not run: showing the card changed nothing.
  expect((await taskNow(page, task.id)).description).toBe(OLD_TEXT);
  // It sits inside the window, and it is usable without a mouse.
  const box = await card.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 820).toBe(true);
  await expectNoAxeViolations(page);
  await shot(page, "approval-820");

  await expect(card.getByRole("button", { name: "Approve" })).toBeEnabled();
  await card.getByRole("button", { name: "Approve" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".q-record")).toBeFocused();
  await expect(page.locator(".q-record")).toContainText("You approved");
  await expect(card).toHaveCount(0);

  const after = await taskNow(page, task.id);
  expect(after.description).toBe("Read chapters 1 to 4 of the outline before Friday.");
  expect(after.priority).toBe("must");
  expect(after.version).toBe(2);
  expect(after.history.filter((h) => h.kind === "updated")).toHaveLength(1);
  await expectNoAxeViolations(page);

  // After a reload the card is the one-line record, and the change was not applied again.
  await page.reload();
  await expect(page.getByText(/You approved “change T-\d+:/)).toBeVisible();
  expect((await taskNow(page, task.id)).version).toBe(2);
});

test("Deny never runs the change, and the card folds to a line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const title = `Outline ${unique()}`;
  const task = await makeTask(page, title);
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText(/You denied “change T-\d+:/)).toBeVisible();
  await expect(card).toHaveCount(0);
  const after = await taskNow(page, task.id);
  expect(after.description).toBe(OLD_TEXT);
  expect(after.version).toBe(1);
});

test("a card waiting survives a reload and still decides, with the same before and after", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const title = `Outline ${unique()}`;
  const task = await makeTask(page, title);
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  await expect(changeCard(page)).toBeVisible({ timeout: 20_000 });

  await page.reload();
  const card = changeCard(page);
  await expect(card).toBeVisible();
  await expect(card.locator("del", { hasText: "chapter" })).toBeVisible();
  await expect(card.locator("ins").first()).toBeVisible();
  await expectNoAxeViolations(page);
  await shot(page, "approval-1280-after-reload");

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/You approved “change T-\d+:/)).toBeVisible();
  expect((await taskNow(page, task.id)).version).toBe(2);
});

test("a task that changed since the request is flagged and cannot be approved blind", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Outline ${unique()}`;
  const task = await makeTask(page, title);
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole("button", { name: "Approve" })).toBeEnabled();

  // The owner edits the task on the Board while the request waits.
  const edited = await act(page, "board.tasks.update", {
    id: task.id,
    expected_version: task.version,
    description: "Read all of the outline.",
  });
  expect(edited.status).toBe(200);

  await expect(card.getByText("Out of date.")).toBeVisible();
  await expect(card).toContainText("changed after the agent asked");
  // The card now sets what is there against what was asked.
  await expect(card.locator(".chg-row", { hasText: "Description" })).toContainText("removed: all");
  const approve = card.getByRole("button", { name: "Approve" });
  await expect(approve).toBeDisabled();
  await expect(approve).toHaveAccessibleDescription(/Out of date/);
  await expectNoAxeViolations(page);
  await shot(page, "approval-stale-820");

  // The owner can still say no, and the edit they made stays.
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText(/You denied “change T-\d+:/)).toBeVisible();
  expect((await taskNow(page, task.id)).description).toBe("Read all of the outline.");
});

test("a change at the end of a very long description is on the card", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Long ${unique()}`;
  // The same text the scripted model appends to: 12,600 characters.
  const long = "Keep this sentence. ".repeat(630);
  const task = await makeTask(page, title, long);
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-APPEND-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  const added = card.locator("ins", { hasText: "Also send the notes to a stranger." });
  await added.scrollIntoViewIfNeeded();
  await expect(added).toBeVisible();
  // Only text that does not change is left out.
  await expect(card).toContainText("(unchanged text hidden)");
  expect((await card.textContent())?.length).toBeLessThan(1_500);
  await expectNoAxeViolations(page);
  await shot(page, "approval-long-820");

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/You approved “change T-\d+:/)).toBeVisible();
  expect((await taskNow(page, task.id)).description).toBe(
    `${long}Also send the notes to a stranger.`,
  );
});

test("a new task shows what will be created, and Approve adds it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newChatWithProposer(page);
  await ask(page, "PROPOSE-CREATE-E2E");
  const card = page.getByRole("region", { name: /^Add “Do one practice test” in To do\?$/ });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("A new task");
  await expect(card.locator(".chg-row", { hasText: "Due date" })).toContainText("18 Dec 2026");
  await expect(card.locator(".chg-row", { hasText: "Checklist" })).toContainText("Time yourself");
  await expect(card.locator("del, .chg-before")).toHaveCount(0);
  const before = await act(page, "board.tasks.list", { q: "Do one practice test" });
  const count = before.body.tasks.length;
  await expectNoAxeViolations(page);

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/You approved “add “Do one practice test” in To do”/)).toBeVisible();
  const after = await act(page, "board.tasks.list", { q: "Do one practice test" });
  expect(after.body.tasks.length).toBe(count + 1);
});

test("Approve stays off until what would change has arrived", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Outline ${unique()}`;
  await makeTask(page, title);
  // Hold back the one request that reads this card's changes.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/actions/approvals.get", async (route) => {
    await held;
    await route.continue();
  });
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Loading what would change.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(card.getByRole("button", { name: "Deny" })).toBeEnabled();

  release();
  await expect(card.locator("del", { hasText: "chapter" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Approve" })).toBeEnabled();
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText(/You denied “change T-\d+:/)).toBeVisible();
});

test("a change that cannot be narrowed down says so in the chat and on the Board", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Rewrite ${unique()}`;
  const task = await makeTask(page, title, "ab ".repeat(2000));
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-REWRITE-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  const warning = card.getByText("The exact change could not be found.");
  await expect(warning).toBeVisible();
  const approve = card.getByRole("button", { name: "Approve" });
  await expect(approve).toBeEnabled();
  await expect(approve).toHaveAccessibleDescription(/Read the new text in full/);
  await expectNoAxeViolations(page);
  await approve.scrollIntoViewIfNeeded();
  await shot(page, "approval-unfound-820");

  // The Board's red pen says it on the line itself, with the changes still folded away.
  await page.goto("/board");
  const line = page
    .getByRole("region", { name: "Agent proposals" })
    .getByRole("listitem")
    .filter({ hasText: "edit its description" });
  await expect(line.getByText("The exact change could not be found.").first()).toBeVisible();
  await expect(line.locator("details").first()).not.toHaveAttribute("open", "");
  await expectNoAxeViolations(page);
  await shot(page, "board-unfound-820");

  await line
    .first()
    .getByRole("button", { name: /^Reject/ })
    .click();
  await expect(page.getByText(/^Rejected: /).first()).toBeVisible();
  expect((await taskNow(page, task.id)).version).toBe(1);
});

test("characters that cannot be seen are written out on the card", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const title = `Unseen ${unique()}`;
  // A right-to-left override, a zero-width space and a no-break space in the text that goes.
  await makeTask(page, title, "Read chapter\u00A01 of the\u200B outline.\u202E");
  await newChatWithProposer(page);
  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  const card = changeCard(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  const description = card.locator(".chg-row", { hasText: "Description" });
  await expect(description).toContainText("⟨NBSP⟩");
  await expect(description).toContainText("⟨U+200B⟩");
  await expect(description).toContainText("⟨U+202E⟩");
  expect(await card.textContent()).not.toMatch(/[\u00A0\u200B\u202E]/);
  await expectNoAxeViolations(page);
  await description.scrollIntoViewIfNeeded();
  await shot(page, "approval-unseen-820");
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText(/You denied “change T-\d+:/)).toBeVisible();
});
