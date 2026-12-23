import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. chat.css is loaded on every screen,
// so this guards the Usage page against another feature's class names hiding its cards or controls.
test.describe.configure({ mode: "serial" });

type Budget = { kind: "money" | "tokens"; limit: number };

type HitCheck = {
  width: number;
  height: number;
  inDocument: boolean;
  inViewport: boolean;
  hitSelf: boolean;
  target: string | null;
};

const CONTROL_SELECTOR =
  ".usage-page button, .usage-page input, .usage-page select, .usage-page textarea, .usage-page a[href]";

// Every enabled control must be reachable by scrolling and must receive the pointer at its centre,
// so a floating card or another feature's stylesheet cannot cover or push a control out of reach.
async function sweepControls(page: Page) {
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeVisible();
  await expect(page.getByLabel("Budget in")).toBeEnabled();
  const controls = page.locator(CONTROL_SELECTOR);
  const total = await controls.count();
  expect(total).toBeGreaterThan(0);
  const swept: string[] = [];
  for (let index = 0; index < total; index++) {
    const control = controls.nth(index);
    if (!(await control.isEnabled())) continue;
    const label = await control.evaluate((el) => {
      const isField =
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement;
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      const fieldLabel = (el as HTMLInputElement).labels?.[0]?.textContent
        ?.replace(/\s+/g, " ")
        .trim();
      return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} ${(isField ? fieldLabel : text) || ""}`.trim();
    });
    await expect(control, label).toBeVisible();
    const hit = await control.evaluate((el): HitCheck => {
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      const root = document.documentElement;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const target = document.elementFromPoint(x, y);
      const described = target
        ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).trim().replace(/\s+/g, ".")}` : ""}`
        : null;
      return {
        width: rect.width,
        height: rect.height,
        inDocument:
          rect.left + window.scrollX >= 0 &&
          rect.top + window.scrollY >= 0 &&
          rect.right + window.scrollX <= root.scrollWidth + 0.5 &&
          rect.bottom + window.scrollY <= root.scrollHeight + 0.5,
        inViewport:
          rect.left >= 0 &&
          rect.top >= 0 &&
          rect.right <= window.innerWidth + 0.5 &&
          rect.bottom <= window.innerHeight + 0.5,
        hitSelf: target !== null && (target === el || el.contains(target)),
        target: described,
      };
    });
    expect(hit.width, label).toBeGreaterThan(0);
    expect(hit.height, label).toBeGreaterThan(0);
    expect(hit.inDocument, `${label} is outside the document scroll area`).toBe(true);
    expect(hit.inViewport, `${label} could not be scrolled into view`).toBe(true);
    expect(hit.hitSelf, `${label} is covered by ${hit.target}`).toBe(true);
    swept.push(label);
  }
  for (const expected of [
    "button Day",
    "button Week",
    "button Month",
    "button Year",
    "button Download CSV",
    "button Save budget",
    "select#budget-kind Budget in",
    "input#budget-limit Monthly limit",
    "input Allow until the end of the month",
  ]) {
    expect(
      swept.some((label) => label.startsWith(expected)),
      `missing ${expected}`,
    ).toBe(true);
  }
}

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
  await expect(page.getByRole("heading", { name: "Usage & budget", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back up" })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Search notes by meaning" })).toHaveCount(0);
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

  await sweepControls(page);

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
