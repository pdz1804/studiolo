import { expect, type Page, test } from "@playwright/test";

async function ask(page: Page, prompt: string) {
  const message = page.getByRole("combobox", { name: "Message" });
  await message.fill(prompt);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("approve a fact, use it in a new chat, then forget it", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto("/settings");
  const profiles = page.getByRole("list", { name: "Model profiles" });
  const fast = profiles
    .getByRole("listitem")
    .filter({ has: page.getByText("fast", { exact: true }) });
  await expect(fast).toBeVisible();
  const setup = fast.getByRole("button", { name: "Set up", exact: true });
  if (await setup.isVisible()) {
    await setup.click();
    const form = page.getByRole("form", { name: "Edit the fast profile" });
    await form.getByLabel("Provider").selectOption("openai");
    await form.getByLabel(/^API key/).fill("sk-e2e-memory-test");
    await form.getByRole("button", { name: "Load models" }).click();
    await form.getByLabel("Model", { exact: true }).selectOption("gpt-e2e");
    await form.getByRole("button", { name: "Save profile" }).click();
    await expect(fast).toContainText("OpenAI · gpt-e2e");
  }

  const fact = `Tôi học bằng ví dụ ngắn ${Date.now().toString(36)}`;
  await page.goto("/chat");
  const newChat = page.getByRole("button", { name: "New chat", exact: true });
  await newChat.click();
  await ask(page, `PROPOSE-MEMORY-E2E:${fact}`);
  const approval = page.getByRole("region", { name: "Remember a fact?" });
  await expect(approval).toContainText(fact);
  await approval.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/You approved.*Remember a fact/)).toBeVisible();

  const firstChatUrl = page.url();
  await newChat.click();
  await expect(page).not.toHaveURL(firstChatUrl);
  await expect(page.getByRole("heading", { name: "New chat", exact: true })).toBeVisible();
  await ask(page, `CHECK-MEMORY-E2E:${fact}`);
  await expect(page.getByText("Fact is in memory.", { exact: true })).toBeVisible();
  const remembered = page.getByRole("region", { name: "Remembered" });
  await expect(remembered.getByText(fact, { exact: true })).toBeVisible();
  const chatUrl = page.url();
  await remembered.getByRole("link", { name: "Manage memory" }).click();
  await page.getByRole("button", { name: `Forget: ${fact}` }).click();
  await expect(page.getByText(fact, { exact: true })).toHaveCount(0);

  await page.goto(chatUrl);
  await ask(page, `CHECK-MEMORY-E2E:${fact}`);
  await expect(page.getByText("Fact is absent.", { exact: true })).toBeVisible();
  await expect(remembered.getByText(fact, { exact: true })).toHaveCount(0);
});
