import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

// Runs in the `capture-e2e` project: a scripted model stands in for the provider. A question holding
// THINK-E2E makes it share a thinking summary word by word before it calls a tool, so the box can
// be watched while it is still thinking. No real provider is called and no real key is used.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-thinking-123";
const SCREENS = process.env.STUDIOLO_SCREENS_DIR;
const ANSWER_START = "Ownership means each value";
const ANSWER_END = "Borrowing lends it out safely";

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

test("thinking streams live in a box with a clock, then folds when the answer starts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/library");
  const seeded = await page.evaluate(async () => {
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
  expect(seeded).toBe(200);

  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await ask(page, "THINK-E2E what does ownership mean?");

  // At once: Thinking with a clock and a Stop button, before any text.
  const box = page.getByRole("region", { name: "What the agent did" });
  await expect(box).toContainText("Thinking");
  await expect(box.getByText(/^\d+ s$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  // The thinking grows inside the box while no answer exists yet.
  await expect(box).toContainText("The owner asks about ownership", { timeout: 15_000 });
  await expect(page.locator(".msg.agent .answer")).toHaveCount(0);
  await expect(box).not.toContainText("citing the note");
  await shot(page, "thinking-live");

  // The tool call shows as a row while the answer has not started.
  await expect(box.getByText("Searched your notes")).toBeVisible({ timeout: 20_000 });
  await shot(page, "thinking-tool-row");

  // The answer starts: the box folds to a one-line summary.
  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText(ANSWER_START, { timeout: 20_000 });
  const folded = page.getByRole("button", { name: /^Thought for \d+ seconds?, used 1 tool/ });
  await expect(folded).toBeVisible();
  await expect(folded).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Searched your notes")).toHaveCount(0);
  await expect(answer).toContainText(ANSWER_END, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await shot(page, "thinking-folded");

  // It opens again: the thinking and the tool row, and the call's details.
  await folded.click();
  await expect(page.getByText(/keeping it short and citing the note/)).toBeVisible();
  await expect(page.getByRole("log", { name: "Messages" }).getByText("search.query")).toBeVisible();
  await page.getByRole("button", { name: "View details of search.query" }).click();
  await expect(page.getByText("Asked for")).toBeVisible();
  await expect(page.getByText("The model got back")).toBeVisible();
  await expect(page.locator(".tool-detail")).toContainText("ownership");
  await shot(page, "thinking-details");
});

test("Stop ends a turn that is still thinking and the next turn works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await ask(page, "THINK-E2E what does ownership mean?");

  const box = page.getByRole("region", { name: "What the agent did" });
  await expect(box).toContainText("The owner asks about ownership", { timeout: 15_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  await expect(page.getByRole("button", { name: /^Stopped after \d+ seconds?/ })).toBeVisible();
  await expect(page.getByText("Stopped before the end")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await shot(page, "stopped");

  // The server ended this thread's run as stopped, not failed and not still running. The run is
  // found by its thread (its subject), because other specs run chat turns on the same server.
  const threadId = new URL(page.url()).searchParams.get("thread");
  expect(threadId).toBeTruthy();
  await expect
    .poll(async () =>
      page.evaluate(async (thread) => {
        const res = await fetch("/api/actions/runs.list", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ limit: 200 }),
        });
        const body = (await res.json()) as {
          runs: { trigger: string; subject: string | null; status: string }[];
        };
        return body.runs.find((run) => run.trigger === "chat" && run.subject === thread)?.status;
      }, threadId),
    )
    .toBe("stopped");

  // The input works again, and a plain question gets its answer.
  await ask(page, "What does ownership mean?");
  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText(ANSWER_END, { timeout: 25_000 });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
});

test("Stop before the reply has begun says the turn was stopped and puts focus back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  // Hold the request in the browser, so the turn is sent but nothing has come back yet. It never
  // reaches the server: Stop cancels it first, and a cancelled in-flight request would reset the
  // socket on the server side.
  await page.route("**/api/chat/*/stream*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.abort().catch(() => undefined);
  });
  await ask(page, "What does ownership mean?");
  await expect(page.getByText("Thinking", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  await expect(page.getByText(/^Stopped after \d+ seconds?$/)).toBeVisible();
  await expect(page.getByText(/Stopped before the end/)).toBeVisible();
  await expect(page.getByText("Thinking", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Message" })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Stopped." })).toHaveCount(1);
  await shot(page, "stopped-while-submitted");

  // The next turn works.
  await page.unroute("**/api/chat/*/stream*");
  await ask(page, "What does ownership mean?");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
});

test("an old answer with no thinking says only how many tools it used, after a reload", async ({
  page,
}) => {
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await ask(page, "What does ownership mean?");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
  // Reload only once the answer is saved: the Stop button is gone when the stream has ended.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await page.reload();
  const row = page.getByRole("button", { name: /^Used 1 tool/ });
  await expect(row).toBeVisible();
  await expect(page.getByText(/Thought for/)).toHaveCount(0);
  await row.click();
  await expect(
    page.getByRole("log", { name: "Messages" }).getByText("Searched your notes"),
  ).toBeVisible();
  await shot(page, "reloaded");
});
