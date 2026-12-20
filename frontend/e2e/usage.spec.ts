import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. chat.css is loaded on every screen,
// so this guards the Usage page against another feature's class names hiding its cards or controls.
test.describe.configure({ mode: "serial" });

type Budget = { kind: "money" | "tokens"; limit: number };

async function call<T>(page: Page, action: string, body: unknown): Promise<T> {
  const result = await page.evaluate(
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
  expect(result.status, `${action}: ${JSON.stringify(result.body)}`).toBe(200);
  return result.body as T;
}

test("usage cards stay in the page flow and the budget saves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto("/settings/usage");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Usage & storage", level: 2 })).toBeVisible();
  const totals = page.locator(".usage-panel.usage-totals");
  const budget = page.locator(".usage-panel.usage-budget");
  await expect(totals).toBeVisible();
  await expect(budget).toBeVisible();
  await expect(page.locator(".usage-card")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);

  const styles = await page.evaluate(() => {
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      const style = getComputedStyle(element);
      return { position: style.position, display: style.display };
    };
    return {
      totals: read(".usage-panel.usage-totals"),
      budget: read(".usage-panel.usage-budget"),
    };
  });
  expect(styles.totals.display).toBe("grid");
  expect(styles.budget.display).toBe("grid");
  expect(styles.totals.position).not.toBe("fixed");
  expect(styles.budget.position).not.toBe("fixed");

  const before = await call<Budget>(page, "settings.budget.get", {});
  try {
    const kind = page.getByLabel("Budget in");
    await expect(kind).toBeEnabled();
    await kind.selectOption("money");
    const limit = page.getByLabel("Monthly limit in US dollars");
    await expect(limit).toBeEnabled();
    await limit.fill("17");
    await page.getByRole("button", { name: "Save budget" }).click();
    await expect(page.getByRole("button", { name: "Save budget" })).toBeEnabled();
    await expect
      .poll(async () => {
        const saved = await call<Budget>(page, "settings.budget.get", {});
        return { kind: saved.kind, limit: saved.limit };
      })
      .toEqual({ kind: "money", limit: 17 });
  } finally {
    await call(page, "settings.budget.set", { kind: before.kind, limit: before.limit });
  }
});
