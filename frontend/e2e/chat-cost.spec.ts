import { expect, type Page, test } from "@playwright/test";

// Runs in the `capture-e2e` project: the real API and UI with a scripted chat model. The browser
// intercepts only the usage and run-detail responses, so the ring's numbers, the answer's tokens and
// the saved summary are deterministic on the shared end-to-end server.
test.describe.configure({ mode: "serial" });

const KEY = "sk-e2e-cost-123";
const ANSWER_END = "Borrowing lends it out safely";
const SUMMARY = "The first messages covered what ownership means and how borrowing works.";

async function ensureFastProfile(page: Page) {
  await page.goto("/settings");
  const profiles = page.getByRole("list", { name: "Model profiles" });
  await expect(profiles.getByText("fast")).toBeVisible();
  if ((await profiles.textContent())?.includes("OpenAI")) return;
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
  await expect(profiles).toContainText("OpenAI");
}

test("a model profile is set up for the scripted model", async ({ page }) => {
  await ensureFastProfile(page);
});

test("the ring fills toward the compaction point and its cards show context, cost and tokens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await ensureFastProfile(page);

  let contextTokens = 4200;
  await page.route("**/api/actions/chat.threads.usage", (route) =>
    route.fulfill({
      json: {
        context_tokens: contextTokens,
        context_window: 10000,
        compact_at: 7000,
        provider: "openai",
        model: "gpt-e2e",
        cost_usd: 0.035,
        priced_runs: 3,
        unpriced_runs: 1,
        cost_note: null,
        summary: SUMMARY,
        summary_messages: 4,
      },
    }),
  );
  const runUsage = {
    input_tokens: 1200,
    output_tokens: 300,
    cache_read_tokens: 640,
    cost_usd: 0.0123,
    provider: "openai",
    model_id: "gpt-e2e",
    price_version: "1.0",
    is_local: false,
  };
  await page.route("**/api/actions/runs.get", async (route) => {
    const response = await route.fetch();
    const payload = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...payload, ...runUsage } });
  });

  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();

  // The ring sits beside Send, fills toward the compaction point and carries no text of its own.
  const sendGroup = page.locator(".send-group");
  const ring = sendGroup.getByRole("button", { name: "Context usage" });
  const send = sendGroup.getByRole("button", { name: "Send", exact: true });
  await expect(ring).toBeVisible();
  await expect(send).toBeVisible();
  await expect(ring).toHaveText("");
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await expect(ring).toHaveAttribute("data-fill", "60");
  await expect(page.locator(".ring-fill")).toHaveAttribute("stroke-dashoffset", "40");

  // Hover shows this chat's tokens, cost estimate, model and the way to its summary.
  await ring.hover();
  const card = page.locator(".context-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Context: 4,200 of 10,000 tokens");
  await expect(card).toContainText("Compacts at 7,000 tokens");
  await expect(card).toContainText("Cost: $0.0350 estimate");
  await expect(card).toContainText("Leaves out 1 run");
  await expect(card).toContainText("Model: OpenAI · gpt-e2e");

  await card.getByRole("button", { name: "View summary" }).click();
  const dialog = page.getByRole("dialog", { name: "Summary of earlier messages" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(SUMMARY);
  await expect(dialog).toContainText("Covers the first 4 messages of this chat.");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(ring).toBeFocused();
  await expect(page.locator(".usage-card")).toHaveCount(0);

  // Keyboard focus opens the card too, and Escape closes it without losing focus.
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await ring.evaluate((element) => (element as HTMLElement).blur());
  await ring.focus();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await expect(ring).toBeFocused();

  // A tap (click) opens it and a second click closes it, even after the pointer leaves.
  await page.mouse.move(5, 5);
  await ring.click();
  await expect(card).toBeVisible();
  await ring.click();
  await page.mouse.move(5, 5);
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await expect(ring).toHaveAttribute("aria-expanded", "false");
  await ring.click();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".usage-card")).toHaveCount(0);

  // After another turn the chat is fuller, so the ring fills further toward the compaction point.
  contextTokens = 5600;
  const box = page.getByRole("combobox", { name: "Message" });
  await box.fill("What does ownership mean?");
  await box.press("Enter");
  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText(ANSWER_END, { timeout: 25_000 });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(ring).toHaveAttribute("data-fill", "80", { timeout: 10_000 });
  await expect(page.locator(".ring-fill")).toHaveAttribute("stroke-dashoffset", "20");

  // Hover an answer: its model, tokens in, cached, tokens out and cost estimate appear.
  const answerWrap = page.locator(".msg.agent .answer-wrap").last();
  await expect(page.locator(".answer-usage")).toHaveCount(0);
  await page.mouse.move(5, 5);
  await answer.hover();
  const answerCard = page.locator(".answer-usage");
  await expect(answerCard).toBeVisible();
  await expect(answerCard.locator("dt").first()).toBeInViewport({ ratio: 1 });
  const msgsBox = await page.locator(".msgs").boundingBox();
  const answerCardBox = await answerCard.boundingBox();
  expect(msgsBox).not.toBeNull();
  expect(answerCardBox).not.toBeNull();
  expect(answerCardBox?.y ?? -1).toBeGreaterThanOrEqual(msgsBox?.y ?? 0);
  expect((answerCardBox?.y ?? 0) + (answerCardBox?.height ?? 0)).toBeLessThanOrEqual(
    (msgsBox?.y ?? 0) + (msgsBox?.height ?? 0) + 0.5,
  );
  await expect(answerCard.locator("dt")).toHaveText([
    "Model",
    "Tokens in",
    "Cached",
    "Tokens out",
    "Cost",
  ]);
  await expect(answerCard.locator("dd")).toHaveText([
    "OpenAI · gpt-e2e",
    "1,200",
    "640",
    "300",
    "$0.0123 estimate",
  ]);
  const describedBy = await answerWrap.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveAttribute("class", /answer-usage/);

  // Keyboard focus on the answer opens the same card, and Escape closes it keeping focus.
  await page.mouse.move(5, 5);
  await expect(page.locator(".answer-usage")).toHaveCount(0);
  await answerWrap.focus();
  await expect(answerCard).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".answer-usage")).toHaveCount(0);
  await expect(answerWrap).toBeFocused();

  // A click pins the answer card and a second click closes it.
  await answer.hover();
  await expect(answerCard).toBeVisible();
  await answer.click();
  await page.mouse.move(5, 5);
  await expect(answerCard).toBeVisible();
  await answer.click();
  await page.mouse.move(5, 5);
  await expect(page.locator(".answer-usage")).toHaveCount(0);

  // No card is left open, so the screen shows no usage numbers at rest.
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await expect(ring).toHaveText("");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the ring card stays inside a narrow phone viewport", async ({ page }) => {
  await page.route("**/api/actions/chat.threads.usage", (route) =>
    route.fulfill({
      json: {
        context_tokens: 4200,
        context_window: 10000,
        compact_at: 7000,
        provider: "openai",
        model: "gpt-e2e",
        cost_usd: 0.035,
        priced_runs: 3,
        unpriced_runs: 1,
        cost_note: null,
        summary: SUMMARY,
        summary_messages: 4,
      },
    }),
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const ring = page.locator(".send-group").getByRole("button", { name: "Context usage" });
  await expect(ring).toBeVisible();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await page.mouse.move(1, 1);
    await ring.click();
    const card = page.locator(".context-card");
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    await ring.click();
    await page.mouse.move(1, 1);
    await expect(page.locator(".usage-card")).toHaveCount(0);
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
