import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. The data dir is shared by every
// test in the run, so each test uses titles no other test can collide with and never asserts on
// global counts.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function localDay(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

test("Today is first in the sidebar and lists what is due and waiting", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("navigation", { name: "Main" });
  await expect(main.getByRole("link").first()).toHaveText("Today");
  await main.getByRole("link", { name: "Today" }).click();
  await expect(page).toHaveURL(/\/today(\?|$)/);
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  for (const heading of ["Notes to review", "Tasks due", "Drafts waiting", "Waiting for you"]) {
    await expect(page.getByRole("heading", { name: new RegExp(`^${heading}`) })).toBeVisible();
  }
  const week = page.getByRole("region", { name: "This week" });
  await expect(week).toContainText("Notes accepted");
  await expect(week).toContainText("Reviews finished");
  await expect(week.locator("dd")).toHaveCount(2);
});

test("Today fits at 800 px with all five goals, a compact week strip", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  const goals = page.getByRole("list", { name: "Weekly goals" });
  await expect(goals.getByRole("listitem")).toHaveCount(5);
  const strip = page.getByRole("list", { name: "Week strip" });
  await expect(strip.locator(":scope > li")).toHaveCount(7);
  // Days read "Mon 21", and nothing that cannot exist yet is listed as unknown.
  await expect(strip.locator("time")).toHaveText(
    Array(7).fill(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}$/),
  );
  await expect(strip.getByText("unknown")).toHaveCount(0);
  await expect(page.locator(".today-next [role=status]")).toHaveCount(0);

  const layout = await page.evaluate(() => {
    const root = document.documentElement;
    const clipped: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      ".today-next, .today-goal, .today-goal-label, .today-goal-value, .today-strip-day, .today-strip-fact",
    )) {
      const rect = element.getBoundingClientRect();
      if (element.scrollWidth > element.clientWidth + 1) clipped.push(element.className);
      if (rect.left < -1 || rect.right > window.innerWidth + 1) clipped.push(element.className);
    }
    return { across: root.scrollWidth - root.clientWidth, clipped };
  });
  expect(layout).toEqual({ across: 0, clipped: [] });
});

test.describe("weekly digest", () => {
  test.describe.configure({ mode: "serial" });

  const digestCount = async (page: Page) =>
    page.evaluate(async () => {
      const res = await fetch("/api/actions/automations.list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as { automations?: Array<{ skill?: string | null }> };
      return (data.automations ?? []).filter((a) => a.skill === "weekly-digest").length;
    });

  const deleteDigests = async (page: Page) => {
    await page.evaluate(async () => {
      const post = async (action: string, body: unknown) => {
        const res = await fetch(`/api/actions/${action}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return res.json();
      };
      const list = (await post("automations.list", {})) as {
        automations?: Array<{ id: string; skill?: string | null }>;
      };
      for (const auto of list.automations ?? []) {
        if (auto.skill === "weekly-digest") await post("automations.delete", { id: auto.id });
      }
    });
  };

  test("turns on in one click and a second click adds nothing", async ({ page }) => {
    await page.goto("/today");
    await deleteDigests(page);
    await page.reload();
    const todayButton = page.getByRole("button", { name: "Turn on weekly digest" });
    await expect(todayButton).toBeVisible();
    await todayButton.dblclick();
    const digest = page.getByRole("group", { name: "Weekly digest" });
    await expect(digest).toContainText("On");
    await expect(todayButton).toHaveCount(0);
    expect(await digestCount(page)).toBe(1);

    await page.reload();
    await expect(page.getByRole("group", { name: "Weekly digest" })).toContainText("On");
    await expect(page.getByRole("button", { name: "Turn on weekly digest" })).toHaveCount(0);
    expect(await digestCount(page)).toBe(1);

    await deleteDigests(page);
    await page.goto("/automations");
    const autoButton = page.getByRole("button", { name: "Turn on weekly digest" });
    await expect(autoButton).toBeVisible();
    await autoButton.click();
    await expect(page.getByRole("group", { name: "Weekly digest" })).toContainText("On");
    await expect(autoButton).toHaveCount(0);
    expect(await digestCount(page)).toBe(1);

    await page.reload();
    await expect(page.getByRole("group", { name: "Weekly digest" })).toContainText("On");
    await expect(page.getByRole("button", { name: "Turn on weekly digest" })).toHaveCount(0);
    expect(await digestCount(page)).toBe(1);
  });

  test("two tabs clicking at once still leave one digest", async ({ page, context }) => {
    await page.goto("/today");
    await deleteDigests(page);
    await page.reload();
    const other = await context.newPage();
    await other.goto("/automations");
    const todayButton = page.getByRole("button", { name: "Turn on weekly digest" });
    const autoButton = other.getByRole("button", { name: "Turn on weekly digest" });
    await expect(todayButton).toBeVisible();
    await expect(autoButton).toBeVisible();
    await Promise.all([todayButton.click(), autoButton.click()]);
    await expect(page.getByRole("group", { name: "Weekly digest" })).toContainText("On");
    await expect(other.getByRole("group", { name: "Weekly digest" })).toContainText("On");
    expect(await digestCount(page)).toBe(1);
    await other.close();
    await deleteDigests(page);
  });
});

test("a task due today shows on Today and opens its board panel", async ({ page }) => {
  const title = `Due today ${unique()}`;
  await page.goto("/board");
  await page.getByRole("button", { name: "Add a task to Inbox" }).click();
  await page.getByLabel("New task in Inbox").fill(title);
  await page.getByLabel("New task in Inbox").press("Enter");
  const card = page.locator("li.card", { hasText: title });
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await card.getByRole("button", { name: /^Open T-/ }).click();

  const panel = page.getByRole("dialog", { name: /^Task T-/ });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Due date").fill(localDay());
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/api/actions/board.tasks.update") &&
      r.request().method() === "POST" &&
      r.ok(),
  );
  await page.getByRole("button", { name: "Save task" }).click();
  await saved;
  await expect(panel.getByRole("heading", { name: title })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Today" }).click();
  const due = page.getByRole("region", { name: /^Tasks due/ });
  const link = due.getByRole("link", { name: title });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/board\?.*task=/);
  await expect(
    page.getByRole("dialog", { name: /^Task T-/ }).getByRole("heading", { name: title }),
  ).toBeVisible();
});
