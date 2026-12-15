import { expect, type Page, test } from "@playwright/test";

// The chat and tool trace use the real local API and UI. The browser intercepts only runs.get to
// supply a deterministic long-result fixture after confirming the short summary was requested.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-workspace-123";
const ANSWER_END = "Borrowing lends it out safely";
const LONG_RESULT = '{"hits":[{"title":"A complete result with enough detail for review"}]}';

async function ensureFastProfile(page: Page) {
  await page.goto("/settings");
  const profiles = page.getByRole("list", { name: "Model profiles" });
  await expect(profiles.getByText("fast")).toBeVisible();
  if ((await profiles.textContent())?.includes("OpenAI · gpt-e2e")) return;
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

test("workspace shows this thread and opens one full result only when asked", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ensureFastProfile(page);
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

  const runRequests: { full_step?: number }[] = [];
  await page.route("**/api/actions/runs.get", async (route) => {
    const body = route.request().postDataJSON() as { id: string; full_step?: number };
    runRequests.push(body);
    const response = await route.fetch();
    const payload = (await response.json()) as {
      step_log: {
        n: number;
        kind: string;
        detail: string | null;
        has_full: boolean;
        full_detail: string | null;
      }[];
    };
    const result = payload.step_log.find((step) => step.kind === "tool_result");
    if (result) {
      result.detail = '{"hits":[{"title":"Short preview"}]}…';
      result.has_full = true;
      result.full_detail = body.full_step ? LONG_RESULT : null;
    }
    await route.fulfill({ response, json: payload });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const message = page.getByRole("combobox", { name: "Message" });
  await message.fill("What does ownership mean?");
  await message.press("Enter");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);

  const workspace = page.getByRole("complementary", { name: "Workspace" });
  await expect(workspace).toBeVisible();
  await expect(workspace.getByRole("link", { name: "What does ownership mean?" })).toBeVisible();
  await expect(workspace).toContainText("Activity");
  await expect(workspace).toContainText("Searched your notes");
  await expect(workspace.getByRole("link", { name: /Rust ownership/ })).toBeVisible();
  expect(runRequests.length).toBeGreaterThan(0);
  expect(runRequests.every((request) => request.full_step === undefined)).toBe(true);

  await page.getByRole("button", { name: /^Used 1 tool/ }).click();
  await page.getByRole("button", { name: "View details of search.query" }).click();
  await expect(page.getByRole("button", { name: "Open full result" })).toBeVisible();
  await page.getByRole("button", { name: "Open full result" }).click();
  await expect(workspace.getByRole("heading", { name: "Searched your notes" })).toBeVisible();
  await expect(workspace).toContainText(/complete result with enough detail/i);
  expect(runRequests.some((request) => request.full_step !== undefined)).toBe(true);
  await page.getByRole("button", { name: "Copy result" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LONG_RESULT);
  await page.getByRole("button", { name: "← Workspace" }).click();

  await page.getByRole("button", { name: "Close the workspace" }).click();
  await expect(page.getByRole("complementary", { name: "Workspace" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open workspace" })).toBeVisible();
  // Let any run fetch still in flight finish quietly before the page reloads.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByRole("button", { name: "Open workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible();

  await page.setViewportSize({ width: 820, height: 850 });
  await expect(page.locator(".chat")).toHaveJSProperty(
    "scrollWidth",
    await page.locator(".chat").evaluate((el) => el.clientWidth),
  );
});
