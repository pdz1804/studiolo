import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. Agent requests are made in a
// second process on the same throwaway data dir, like the Board proposal test does.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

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

async function makeTask(page: Page, title: string) {
  await page.goto("/board");
  const made = await act(page, "board.tasks.create", {
    title,
    description: "Read the outline.",
    column: "inbox",
  });
  expect(made.status).toBe(200);
  return made.body as { id: string };
}

function proposeMove(title: string, column: string): string {
  const id = execFileSync(
    "uv",
    [
      "run",
      "python",
      "-m",
      "tests.e2e_board_agent",
      "--title",
      title,
      "--column",
      column,
      "--actor",
      "agent:planner",
    ],
    {
      cwd: resolve(process.cwd(), "..", "backend"),
      env: { ...process.env, STUDIOLO_HOME: process.env.STUDIOLO_E2E_HOME },
      shell: process.platform === "win32",
      encoding: "utf8",
    },
  ).trim();
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

test("three requests are approved at once and an out-of-date card is left alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const suffix = unique();
  const titles = [`BatchA-${suffix}`, `BatchB-${suffix}`, `BatchC-${suffix}`] as const;
  const staleTitle = `BatchStale-${suffix}`;
  const taskA = await makeTask(page, titles[0]);
  const taskB = await makeTask(page, titles[1]);
  const taskC = await makeTask(page, titles[2]);
  const staleTask = await makeTask(page, staleTitle);
  const tasks = [taskA, taskB, taskC];
  const moved = [
    proposeMove(titles[0], "doing"),
    proposeMove(titles[1], "doing"),
    proposeMove(titles[2], "doing"),
  ];
  const staleApproval = proposeMove(staleTitle, "doing");

  // The owner removes the task behind the fourth request while it waits.
  const removed = await act(page, "board.tasks.delete", { id: staleTask.id });
  expect(removed.status).toBe(200);

  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
  const row = (id: string) => page.locator(`li.today-approval[data-approval-id="${id}"]`);
  for (let i = 0; i < titles.length; i += 1) {
    const goodRow = row(moved[i] ?? "");
    await expect(goodRow).toContainText(titles[i] ?? "");
  }
  const staleRow = row(staleApproval);
  await expect(staleRow.getByText("Out of date.")).toBeVisible();
  const staleBox = staleRow.getByRole("checkbox");
  await expect(staleBox).toBeDisabled();
  await expect(staleBox).not.toBeChecked();

  for (const id of moved) {
    const box = row(id).getByRole("checkbox");
    await expect(box).toBeEnabled();
    await box.check();
  }
  const approve = page.getByRole("button", { name: "Approve selected (3)" });
  await expect(approve).toBeEnabled();
  await expect(approve).toBeVisible();

  const results = new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect((await results).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);

  await approve.click();
  const status = page.getByRole("status").filter({ hasText: "Batch results" });
  await expect(status).toBeVisible({ timeout: 15_000 });
  await expect(status.getByRole("listitem")).toHaveCount(3);
  await expect(status.getByRole("listitem").filter({ hasText: "Approved" })).toHaveCount(3);

  // The three cards leave the waiting list and the moves ran.
  for (const id of moved) await expect(row(id)).toHaveCount(0);
  for (const task of tasks) {
    const after = await act(page, "board.tasks.get", { id: task.id });
    expect(after.body.column).toBe("doing");
  }

  // The out-of-date card stays waiting and was never decided.
  await expect(staleRow.getByText("Out of date.")).toBeVisible();
  await expect(staleRow.getByRole("checkbox")).toBeDisabled();
  const pending = await act(page, "approvals.list", { status: "pending", limit: 100 });
  const ids = (pending.body.approvals as Array<{ id: string }>).map((a) => a.id);
  expect(ids).toContain(staleApproval);
  for (const id of moved) expect(ids).not.toContain(id);
});
