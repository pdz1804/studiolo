import { expect, type Page, test } from "@playwright/test";

// Runs only in the `capture-e2e` project: the test-only backend injects a scripted chat model (it
// is only usable after a profile is set in Settings), an in-memory keychain and one agent-writable
// test action. Everything else is the real app in a real browser. The steps share one server, so
// they run in order.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-secret-123";
const ANSWER_START = "Ownership means each value";
const ANSWER_END = "Borrowing lends it out safely";

async function seedNote(page: Page) {
  // Same-origin fetch from the page: the session cookie and the Origin header come with it.
  const status = await page.evaluate(async () => {
    const res = await fetch("/api/actions/library.notes.create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Rust ownership",
        body: "Ownership means each value has one owner. Borrowing lends it out.",
      }),
    });
    return res.status;
  });
  expect(status).toBe(200);
}

test("set a model profile in Settings, with the key kept out of the page", async ({ page }) => {
  await page.goto("/settings");
  const profiles = page.getByRole("list", { name: "Model profiles" });
  await expect(profiles.getByText("fast")).toBeVisible();

  // Other spec files share this server and may set up "fast" first: open its own row's button,
  // which reads "Set up" or "Edit" depending on who got there first.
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

  await expect(
    page.getByRole("status").filter({ hasText: "Saved the fast profile" }),
  ).toBeVisible();
  await expect(profiles).toContainText("OpenAI · gpt-e2e");
  await expect(profiles).toContainText("key set ✓");
  await expect(page.locator("body")).not.toContainText(KEY);
  await expect(page.locator(`input[value="${KEY}"]`)).toHaveCount(0);

  await page.getByRole("button", { name: "Test connection for fast" }).click();
  await expect(profiles).toContainText("Works: the model answered");
});

test("chat streams an answer word by word and cites a note", async ({ page }) => {
  await page.goto("/library");
  await seedNote(page);

  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill("What does ownership mean?");
  await box.press("Enter");

  // The answer grows on screen: some of it is there while the end of it is not yet.
  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText(ANSWER_START, { timeout: 15_000 });
  await expect(answer).not.toContainText(ANSWER_END);
  await expect(answer).toContainText(ANSWER_END, { timeout: 20_000 });

  // Citations link to the Library reader; the notes used are listed under the answer.
  const cite = page.getByRole("link", { name: "Source 1: Rust ownership" }).first();
  await expect(cite).toBeVisible();
  await expect(page.getByRole("list", { name: "Notes this answer used" })).toContainText(
    "Rust ownership",
  );

  // The box above the answer says what the agent did, one row per tool call.
  await page.getByRole("button", { name: /^Used 1 tool/ }).click();
  const steps = page.getByRole("list", { name: "Steps the agent took" });
  await expect(steps).toContainText("Searched your notes");
  await expect(steps).toContainText("search.query");

  await cite.click();
  await expect(page).toHaveURL(/\/library\?.*note=/);
  await expect(page.getByRole("heading", { name: "Rust ownership" })).toBeVisible();
});

test("an agent's write waits as an approval until the owner approves it", async ({ page }) => {
  // Build an agent that may call the test write action, in the builder.
  await page.goto("/agents");
  await page.getByRole("button", { name: "New agent" }).click();
  const builder = page.getByRole("form", { name: "New agent" });
  await builder.getByLabel("Name", { exact: true }).fill("Note taker");
  await builder.getByLabel("Instructions").fill("Save a note when asked.");
  await builder.getByLabel("test.write_note").check();
  await builder.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Created @note-taker" })).toBeVisible();
  await expect(page.getByRole("region", { name: "@note-taker" })).toBeVisible();

  // Test run: opens a chat with that agent and asks its first question by itself.
  await page.getByRole("button", { name: "Test run" }).click();
  await expect(page).toHaveURL(/\/chat\?/);
  await expect(page.locator(".msg.agent .answer").last()).toContainText(
    "waiting for your approval",
    {
      timeout: 20_000,
    },
  );

  // An action that cannot describe itself still shows what it was asked, in its own card.
  const card = page.getByRole("region", { name: "Allow test.write_note?" });
  await expect(card).toBeVisible();
  await expect(card.locator("pre.step-detail")).toContainText("Agent note");
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/You approved “test\.write_note”/)).toBeVisible();
});

test("a deleted agent can be brought back with Undo", async ({ page }) => {
  await page.goto("/agents?agent=note-taker");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "moved to Trash" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /@Note taker/ })).toBeVisible();
});

test("a long conversation scrolls in the messages only, never the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill(Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await box.press("Enter");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 20_000,
  });

  const spare = (selector: string) =>
    page.evaluate((css) => {
      const el = document.querySelector(css) as HTMLElement;
      return el.scrollHeight - el.clientHeight;
    }, selector);
  expect(await spare(".msgs")).toBeGreaterThan(200);
  expect(await spare("html")).toBe(0);
  expect(await spare(".view")).toBe(0);
});
