import { expect, type Page, test } from "@playwright/test";

declare global {
  interface Window {
    __studioloQueuedMessages?: number;
  }
}

// Runs in the `capture-e2e` project: everything is the real app in a real browser, with the
// test-only server's scripted model standing in for a provider. Steps share one server and run in
// order. A queued message is sent for the owner after the answer being written ends.
test.describe.configure({ mode: "serial", timeout: 90_000 });

const KEY = "sk-e2e-queue-123";
const ANSWER_START = "Ownership means each value";
const ANSWER_END = "Borrowing lends it out safely";
const BUDGET_QUESTION = "You reached this month's budget.";
const ALLOW_MONTH = "Allow until the end of the month";
// The finished, wordless Vercel AI stream the server sends when a message is held at the budget.
const WORDLESS_STREAM =
  'data: {"type":"start"}\n\n' +
  'data: {"type":"start-step"}\n\n' +
  'data: {"type":"finish-step"}\n\n' +
  'data: {"type":"finish","finishReason":"stop"}\n\n' +
  "data: [DONE]\n\n";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let skillId = "";

type Sent = { url: string; body: Record<string, unknown>; text: string };

function lastText(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const last = messages[messages.length - 1] as
    | { parts?: { type: string; text?: string }[] }
    | undefined;
  return last?.parts?.find((part) => part.type === "text")?.text ?? "";
}

/** Every chat stream request this page makes, with the message it carries. */
function watchStreams(page: Page) {
  const sent: Sent[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!/^\/api\/chat\/[^/]+\/stream$/.test(url.pathname)) return;
    const raw = request.postData();
    if (!raw) return;
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    sent.push({ url: request.url(), body, text: lastText(body) });
  });
  return sent;
}

const messageStreams = (sent: Sent[]) => sent.filter((s) => !s.body.answer);

const box = (page: Page) => page.getByRole("combobox", { name: "Message" });
const queue = (page: Page) => page.getByRole("region", { name: "Queued messages" });
const queueItems = (page: Page) => queue(page).locator(".queue-item");

async function ask(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press("Enter");
}

async function newChat(page: Page) {
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(box(page)).toBeVisible();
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

test("a model profile and a skill for the queue tests are set up", async ({ page }) => {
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
  await expect(profiles).toContainText("gpt-e2e");

  await page.goto("/chat");
  const made = await act(page, "skills.save", {
    name: `queue-search-${unique()}`,
    description: "Searches the owner's notes for the queue browser test.",
    body: "Search the owner's notes and answer briefly.",
    allowed_actions: ["search.query"],
  });
  expect(made.status).toBe(200);
  skillId = (made.body as { id: string }).id;
});

test("Enter during an answer queues a message, and each queued message runs with the agent and skill picked for it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  await newChat(page);

  await ask(page, "What does ownership mean?");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

  // Pick the agent and the skill for the first message while the answer is still being written.
  await box(page).fill("@librarian");
  await page.getByRole("option", { name: /@Librarian/ }).click();
  await box(page).fill(`/${skillId}`);
  await page.getByRole("option", { name: new RegExp(`/${skillId}`) }).click();
  await expect(page.getByText("Using")).toContainText(`/${skillId}`);
  await ask(page, "first queued");

  const q = queue(page);
  await expect(q).toBeVisible();
  const first = q.locator(".queue-item", { hasText: "first queued" });
  await expect(first).toContainText("Not sent yet");
  await expect(first).toContainText("@librarian");
  await expect(first).toContainText(`/${skillId}`);
  await expect(box(page)).toHaveValue("");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

  // The second message is queued with another agent and no skill, and the box is free again.
  await box(page).fill("@studiolo");
  await page.getByRole("option", { name: /@Studiolo/ }).click();
  await ask(page, "second queued");
  const second = q.locator(".queue-item", { hasText: "second queued" });
  await expect(second).toContainText("@studiolo");
  await expect(second).not.toContainText(`/${skillId}`);
  await expect(box(page)).toHaveValue("");

  // They go out on their own, in order, each with the agent and skill it was queued with.
  await expect(q).toHaveCount(0, { timeout: 40_000 });
  await expect
    .poll(() => messageStreams(sent).map((s) => s.text))
    .toEqual(["What does ownership mean?", "first queued", "second queued"]);
  const [firstRun, secondRun, thirdRun] = messageStreams(sent);
  const firstUrl = new URL(firstRun?.url ?? "");
  expect(firstUrl.searchParams.get("agent")).toBe("studiolo");
  expect(firstUrl.searchParams.get("skill")).toBeNull();
  const secondUrl = new URL(secondRun?.url ?? "");
  expect(secondUrl.searchParams.get("agent")).toBe("librarian");
  expect(secondUrl.searchParams.get("skill")).toBe(skillId);
  const thirdUrl = new URL(thirdRun?.url ?? "");
  expect(thirdUrl.searchParams.get("agent")).toBe("studiolo");
  expect(thirdUrl.searchParams.get("skill")).toBeNull();

  // Each was saved as an ordinary message and answer in the thread.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 30_000,
  });
  await page.reload();
  const log = page.getByRole("log", { name: "Messages" });
  await expect(log).toContainText("What does ownership mean?");
  await expect(log).toContainText("first queued");
  await expect(log).toContainText("second queued");
  await expect(page.locator(".msg.agent .answer")).toHaveCount(3, { timeout: 20_000 });
});

test("at most five wait; Stop pauses, Edit and Remove change the queue, and Resume sends it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  await newChat(page);

  // Slow thinking leaves plenty of time to fill the queue before the answer starts.
  await ask(page, "THINK-E2E What does ownership mean?");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  for (const text of ["one", "two", "three", "four", "five"]) await ask(page, text);
  const q = queue(page);
  await expect(queueItems(page)).toHaveCount(5);
  await expect(q.locator(".queue-count")).toHaveText("5 of 5");

  // A sixth does not go in; the text stays in the box and the queue says why.
  await ask(page, "six");
  await expect(queueItems(page)).toHaveCount(5);
  await expect(q.getByText("At most 5 messages can wait. Send or remove one first.")).toBeVisible();
  await expect(box(page)).toHaveValue("six");
  await box(page).fill("");

  // Stop pauses the queue: nothing more is sent until Resume.
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(q.getByRole("status")).toHaveText("Stopped. Resume to send the queued messages.");
  await expect(q.getByRole("button", { name: "Resume" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await page.waitForTimeout(600);
  expect(messageStreams(sent)).toHaveLength(1);

  // Edit brings a queued message back into the box; changed, it joins the end again.
  const two = q.locator(".queue-item", { hasText: "two" });
  await two.getByRole("button", { name: "Edit" }).click();
  await expect(queueItems(page)).toHaveCount(4);
  await expect(box(page)).toHaveValue("two");
  await box(page).fill("two edited");
  await box(page).press("Enter");
  await expect(queueItems(page)).toHaveCount(5);
  await expect(queueItems(page).last()).toContainText("two edited");
  await expect(box(page)).toHaveValue("");

  // Remove drops messages for good.
  await q
    .locator(".queue-item", { hasText: "three" })
    .getByRole("button", { name: "Remove" })
    .click();
  await q
    .locator(".queue-item", { hasText: "four" })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(queueItems(page)).toHaveCount(3);
  await page.waitForTimeout(400);
  expect(messageStreams(sent)).toHaveLength(1);

  // Resume sends what is left, in order, one after another.
  await q.getByRole("button", { name: "Resume" }).click();
  await expect(q).toHaveCount(0, { timeout: 45_000 });
  await expect
    .poll(() => messageStreams(sent).map((s) => s.text))
    .toEqual(["THINK-E2E What does ownership mean?", "one", "five", "two edited"]);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 30_000,
  });
});

test("Send now stops the answer, keeps what was written, and sends that message first", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  await newChat(page);

  await ask(page, "What does ownership mean?");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await ask(page, "first in line");
  await ask(page, "send me now");
  const q = queue(page);
  await expect(queueItems(page)).toHaveCount(2);

  // Wait until the answer is being written, then run out of patience with it.
  const answer = page.locator(".msg.agent .answer").last();
  await expect(answer).toContainText(ANSWER_START, { timeout: 15_000 });
  await expect(answer).not.toContainText(ANSWER_END);
  await q
    .locator(".queue-item", { hasText: "send me now" })
    .getByRole("button", { name: "Send now" })
    .click();

  // What had been written stays, marked as stopped.
  const partial = page.locator(".msg.agent", { hasText: "Stopped before the end" });
  await expect(partial).toBeVisible();
  await expect(partial).toContainText(ANSWER_START);
  await expect(partial).not.toContainText(ANSWER_END);

  // It goes first, then the message that was ahead of it.
  await expect
    .poll(() => messageStreams(sent).map((s) => s.text), { timeout: 15_000 })
    .toEqual(["What does ownership mean?", "send me now", "first in line"]);
  await expect(q).toHaveCount(0);
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 25_000,
  });
});

test("the queue waits while a question is open, the box stays held, and it carries on once answered", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  await newChat(page);

  await ask(page, "What does ownership mean?");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await ask(page, "ASK-BUTTONS-E2E write me a summary");
  await ask(page, "after the question");
  await expect(queueItems(page)).toHaveCount(2);

  const card = page.getByRole("region", { name: "Which colour should the summary use?" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  const q = queue(page);
  await expect(queueItems(page)).toHaveCount(1);
  await expect(queueItems(page)).toContainText("after the question");
  await expect(q.getByRole("status")).toHaveText("Answer the question above to carry on.");
  await expect(q.getByRole("button", { name: "Resume" })).toHaveCount(0);
  await expect(box(page)).toBeDisabled();
  await page.waitForTimeout(700);
  expect(messageStreams(sent).map((s) => s.text)).toEqual([
    "What does ownership mean?",
    "ASK-BUTTONS-E2E write me a summary",
  ]);

  await card.getByRole("button", { name: "Red" }).click();
  await expect(page.getByText("You answered: Red")).toBeVisible();
  await expect(q).toHaveCount(0, { timeout: 40_000 });
  await expect
    .poll(() => messageStreams(sent).map((s) => s.text))
    .toEqual([
      "What does ownership mean?",
      "ASK-BUTTONS-E2E write me a summary",
      "after the question",
    ]);
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
});

test("the queue waits while an approval is pending and goes on once it is approved", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const suffix = unique();
  const title = `Queue approval ${suffix}`;
  await page.goto("/board");
  const task = await act(page, "board.tasks.create", {
    title,
    description: "Read chapter 1 of the outline.",
    column: "todo",
  });
  expect(task.status).toBe(200);
  const proposer = await act(page, "agents.save", {
    name: `Queue proposer ${suffix}`,
    description: "Proposes Board changes for the queue test.",
    instructions: "BOARD-PROPOSER-E2E Propose board changes.",
    allowed_actions: ["board.tasks.list", "board.tasks.update"],
  });
  expect(proposer.status).toBe(200);
  const agentId = (proposer.body as { id: string }).id;

  const sent = watchStreams(page);
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await box(page).fill(`@${agentId}`);
  await page.getByRole("option", { name: new RegExp(`Queue proposer ${suffix}`) }).click();
  await expect(page.getByText("Answers from")).toContainText(`Queue proposer ${suffix}`);

  await ask(page, `PROPOSE-UPDATE-E2E:${title}`);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  // The queued message picks an agent that can answer a plain question afterwards.
  await box(page).fill("@studiolo");
  await page.getByRole("option", { name: /@Studiolo/ }).click();
  await ask(page, "after the approval");

  const q = queue(page);
  await expect(queueItems(page)).toHaveCount(1);
  const card = page.getByRole("region", { name: /^Change T-\d+: .*description\?$/ });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(q.getByRole("status")).toHaveText("An approval is waiting for your decision.");
  await expect(q.getByRole("button", { name: "Resume" })).toHaveCount(0);
  await page.waitForTimeout(700);
  expect(messageStreams(sent).map((s) => s.text)).toEqual([`PROPOSE-UPDATE-E2E:${title}`]);

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator(".q-record")).toContainText("You approved");
  await expect(q).toHaveCount(0, { timeout: 30_000 });
  const queuedRun = messageStreams(sent).find((s) => s.text === "after the approval");
  expect(new URL(queuedRun?.url ?? "").searchParams.get("agent")).toBe("studiolo");
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
});

test("the queue pauses at the budget with the budget message and goes on once the month is allowed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  await page.route("**/api/chat/*/stream*", async (route) => {
    const request = route.request();
    let body: Record<string, unknown> = {};
    try {
      body = (request.postDataJSON() as Record<string, unknown>) ?? {};
    } catch {
      await route.continue();
      return;
    }
    if (body.answer || lastText(body) !== "budget second") {
      await route.continue();
      return;
    }
    // Hold this one message at the budget without touching the server's global budget setting:
    // add the budget question the server would add, then send its wordless stream.
    const threadId = new URL(request.url()).pathname.split("/")[3] ?? "";
    const added = await act(page, "test.chat.budget_question", {
      thread_id: threadId,
      pending_text: "budget second",
    });
    expect(added.status).toBe(200);
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "Cache-Control": "no-cache", "X-Accel-Buffering": "no" },
      body: WORDLESS_STREAM,
    });
  });

  try {
    await newChat(page);
    await ask(page, "What does ownership mean?");
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await ask(page, "budget second");
    await ask(page, "budget third");
    await expect(queueItems(page)).toHaveCount(2);

    // The message that hit the limit is held in the budget question; the queue waits under it,
    // with no Resume button (only the question's two choices can move it on) and the box held.
    const card = page.getByRole("region", { name: BUDGET_QUESTION });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText("budget second");
    await expect(card.getByRole("button", { name: "Send this one" })).toBeVisible();
    await expect(card.getByRole("button", { name: ALLOW_MONTH })).toBeVisible();
    const q = queue(page);
    await expect(queueItems(page)).toHaveCount(1);
    await expect(queueItems(page)).toContainText("budget third");
    await expect(q.getByRole("status")).toHaveText(BUDGET_QUESTION);
    await expect(q.getByRole("button", { name: "Resume" })).toHaveCount(0);
    await expect(box(page)).toBeDisabled();
    await page.waitForTimeout(600);
    expect(messageStreams(sent).map((s) => s.text)).toEqual([
      "What does ownership mean?",
      "budget second",
    ]);

    // Allowing the rest of the month replays the held message, then the queue sends the next one.
    await card.getByRole("button", { name: ALLOW_MONTH }).click();
    await expect(page.getByText(`You answered: ${ALLOW_MONTH}`)).toBeVisible();
    await expect
      .poll(() =>
        sent.some(
          (s) =>
            (s.body.answer as { choices?: string[] } | undefined)?.choices?.[0] === ALLOW_MONTH,
        ),
      )
      .toBe(true);
    await expect
      .poll(() => messageStreams(sent).map((s) => s.text), { timeout: 30_000 })
      .toEqual(["What does ownership mean?", "budget second", "budget third"]);
    await expect(page.locator(".msg.agent .answer")).toHaveCount(3, { timeout: 40_000 });
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(queue(page)).toHaveCount(0);
  } finally {
    await page.unroute("**/api/chat/*/stream*");
    // The allowance is server-wide: leave the shared server as if the budget test never ran.
    await act(page, "settings.budget.allow", { allowed: false }).catch(() => undefined);
  }
});

test("a switch to another chat keeps the queue paused until Resume", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  const suffix = unique();
  await newChat(page);
  const threadA = new URL(page.url()).searchParams.get("thread") ?? "";
  expect(threadA).not.toBe("");
  const titleA = `Queue switch ${suffix}`;
  const renamed = await act(page, "chat.threads.rename", { id: threadA, title: titleA });
  expect(renamed.status).toBe(200);
  const railItem = page.locator(".rail-i", { hasText: titleA });
  await expect(railItem).toBeVisible();

  await ask(page, `What does ownership mean? ${suffix}`);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await ask(page, "stays with chat A");
  await expect(queueItems(page)).toHaveCount(1);

  // Leave while the first answer is still being written.
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(box(page)).toBeEnabled();
  await expect(queue(page)).toHaveCount(0);

  // Back in the first chat, the queue is still there but paused; nothing was sent meanwhile.
  await railItem.click();
  const q = queue(page);
  await expect(q).toBeVisible();
  await expect(queueItems(page)).toContainText("stays with chat A");
  await expect(q.getByRole("status")).toHaveText(
    "You switched chats. Resume to send the queued messages.",
  );
  await page.waitForTimeout(600);
  expect(messageStreams(sent).some((s) => s.text === "stays with chat A")).toBe(false);

  await q.getByRole("button", { name: "Resume" }).click();
  await expect(q).toHaveCount(0, { timeout: 25_000 });
  await expect
    .poll(() => messageStreams(sent).some((s) => s.text === "stays with chat A"))
    .toBe(true);
  await expect(page.locator(".msg.agent .answer").last()).toContainText(ANSWER_END, {
    timeout: 25_000,
  });
});

test("a visit to another screen keeps the queue paused until Resume", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sent = watchStreams(page);
  const suffix = unique();
  await newChat(page);
  const threadA = new URL(page.url()).searchParams.get("thread") ?? "";
  expect(threadA).not.toBe("");
  const titleA = `Queue screen ${suffix}`;
  const renamed = await act(page, "chat.threads.rename", { id: threadA, title: titleA });
  expect(renamed.status).toBe(200);
  const main = page.getByRole("navigation", { name: "Main" });
  await expect(main.getByRole("link", { name: "Chat" })).toBeVisible();

  await ask(page, `What does ownership mean? ${suffix}`);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await ask(page, "first away");
  await ask(page, "second away");
  await expect(queueItems(page)).toHaveCount(2);
  const before = messageStreams(sent).map((s) => s.text);

  // Leave the chat screen for the Library; the queue lives on with the window.
  await main.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library/);
  await expect(queue(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__studioloQueuedMessages)).toBe(2);
  await page.waitForTimeout(600);
  expect(messageStreams(sent).map((s) => s.text)).toEqual(before);

  // Back through the sidebar, the first chat still holds both messages, paused.
  await main.getByRole("link", { name: "Chat" }).click();
  await page.locator(".rail-i", { hasText: titleA }).click();
  const q = queue(page);
  await expect(q).toBeVisible();
  await expect(queueItems(page)).toHaveCount(2);
  await expect(queueItems(page).first()).toContainText("first away");
  await expect(queueItems(page).last()).toContainText("second away");
  await expect(q.getByRole("status")).toHaveText(
    "You switched chats. Resume to send the queued messages.",
  );
  expect(messageStreams(sent).map((s) => s.text)).toEqual(before);

  await q.getByRole("button", { name: "Resume" }).click();
  await expect(q).toHaveCount(0, { timeout: 35_000 });
  await expect
    .poll(() => messageStreams(sent).map((s) => s.text))
    .toEqual([...before, "first away", "second away"]);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 30_000,
  });
});

test("leaving with a queued message asks first, and without one leaves at once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await newChat(page);
  await ask(page, "What does ownership mean?");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await ask(page, "keep me");
  await expect(queueItems(page)).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__studioloQueuedMessages)).toBe(1);

  // The same beforeunload warning a window close runs: asking, then staying, keeps the queue.
  let asked = 0;
  page.on("dialog", async (dialog) => {
    asked += 1;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
  });
  void page.reload().catch(() => undefined);
  await expect.poll(() => asked).toBe(1);
  await expect(queueItems(page)).toContainText("keep me");
  await expect(box(page)).toBeAttached();

  // With the queue empty the warning is gone and the page leaves.
  await queue(page).getByRole("button", { name: "Remove" }).click();
  await expect(queue(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__studioloQueuedMessages)).toBe(0);
  page.removeAllListeners("dialog");
  await page.reload();
  await expect(box(page)).toBeVisible();
});
