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

const ZERO_TOTALS = {
  runs: 0,
  input_tokens: 0,
  output_tokens: 0,
  tokens: 0,
  cost_usd: null,
  priced_runs: 0,
  left_out_runs: 0,
  price_unknown_runs: 0,
  before_cost_tracking_runs: 0,
  local_runs: 0,
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayLabel(iso: string) {
  const [, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]}`;
}

function nextDay(iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function dailyDay(date: string, cost: number | null, kind: string, tokens: number) {
  return {
    ...ZERO_TOTALS,
    runs: 1,
    input_tokens: tokens,
    tokens,
    cost_usd: cost,
    priced_runs: cost === null ? 0 : 1,
    left_out_runs: cost === null ? 1 : 0,
    price_unknown_runs: cost === null ? 1 : 0,
    date,
    by_kind: [{ kind, tokens }],
    new_notes: 0,
  };
}

function usageReport(start: string, end: string, daily: ReturnType<typeof dailyDay>[]) {
  const totals = {
    ...ZERO_TOTALS,
    runs: 3,
    input_tokens: 2400,
    output_tokens: 600,
    tokens: 3000,
    cost_usd: 0.08,
    priced_runs: 3,
  };
  return {
    period: null,
    start: `${start}T00:00:00+00:00`,
    end: `${end}T00:00:00+00:00`,
    previous_start: "2026-01-01T00:00:00+00:00",
    previous_end: "2026-02-01T00:00:00+00:00",
    totals,
    previous_totals: { ...totals, runs: 2, tokens: 2000, cost_usd: 0.04, priced_runs: 2 },
    previous_new_notes: 1,
    daily,
    by_kind: [
      { ...totals, kind: "chat" },
      { ...totals, kind: "automation" },
      { ...totals, kind: "capture" },
      { ...totals, kind: "summary" },
      { ...totals, kind: "other" },
    ],
    by_model: [{ ...totals, provider: "openai", model: "gpt-e2e", profiles: ["fast"] }],
    dearest_chats: [{ ...totals, thread_id: "t1", title: "Usage test chat" }],
    notes_by_writer: [
      { writer: "owner", notes: 2 },
      { writer: "app_agent", notes: 1 },
      { writer: "outside_agent", notes: 0 },
      { writer: "import", notes: 0 },
      { writer: "unknown", notes: 0 },
    ],
  };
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

test("presets and dates change the charts, the table and the CSV range", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const usageBodies: Array<{ period?: string; from?: string; to?: string }> = [];
  const exportBodies: Array<{ period?: string; from?: string; to?: string }> = [];

  const monthDaily = [
    dailyDay("2026-12-01", 0.02, "chat", 1200),
    dailyDay("2026-12-02", 0.05, "automation", 800),
    dailyDay("2026-12-03", 0.01, "other", 400),
  ];
  const yearDaily = [
    dailyDay("2026-03-01", 0.2, "chat", 2000),
    dailyDay("2026-08-01", 0.4, "summary", 1000),
  ];

  await page.route("**/api/actions/settings.usage.get", async (route) => {
    const body = route.request().postDataJSON() as {
      period?: string;
      from?: string;
      to?: string;
    };
    usageBodies.push(body);
    if (body.from || body.to) {
      const from = body.from ?? body.to ?? "";
      const to = body.to ?? body.from ?? "";
      await route.fulfill({
        json: usageReport(from, nextDay(to), [
          dailyDay(from, 0.04, "chat", 1000),
          dailyDay(to, null, "capture", 500),
        ]),
      });
      return;
    }
    if (body.period === "year") {
      await route.fulfill({
        json: usageReport("2026-01-01", "2027-01-01", yearDaily),
      });
      return;
    }
    await route.fulfill({
      json: usageReport("2026-12-01", "2027-01-01", monthDaily),
    });
  });
  await page.route("**/api/actions/settings.usage.export", async (route) => {
    exportBodies.push(
      route.request().postDataJSON() as { period?: string; from?: string; to?: string },
    );
    await route.fulfill({
      json: {
        filename: "studiolo-usage-2026-12-05.csv",
        content_type: "text/csv; charset=utf-8",
        content: "time,kind,model,tokens,cost\n",
        runs: 2,
      },
    });
  });

  await page.goto("/settings/usage");
  const costChart = page.getByRole("img", {
    name: "Estimated cost per day from 1 Dec to 3 Dec",
  });
  await expect(costChart).toBeVisible();
  await expect(costChart.locator("circle")).toHaveCount(3);
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-12-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-12-31");
  const kindsChart = page.getByRole("img", {
    name: "Tokens by kind of work per day from 1 Dec to 3 Dec",
  });
  await expect(kindsChart.locator(".usage-bar-seg")).toHaveCount(3);
  await expect(kindsChart).toBeVisible();

  await page.getByRole("button", { name: "This year" }).click();
  await expect.poll(() => usageBodies).toContainEqual({ period: "year" });
  await expect(
    page.getByRole("img", { name: "Estimated cost per day from 1 Mar to 1 Aug" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "7 days" }).click();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const fromSeven = `${sevenDaysAgo.getFullYear()}-${String(sevenDaysAgo.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(sevenDaysAgo.getDate()).padStart(2, "0")}`;
  await expect.poll(() => usageBodies).toContainEqual({ from: fromSeven, to: today });
  await expect(
    page.getByRole("img", {
      name: `Estimated cost per day from ${dayLabel(fromSeven)} to ${dayLabel(today)}`,
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "This month" }).click();
  await expect(
    page.getByRole("img", { name: "Estimated cost per day from 1 Dec to 3 Dec" }),
  ).toBeVisible();

  await page.getByLabel("From", { exact: true }).fill("2026-12-05");
  await expect
    .poll(() => usageBodies)
    .toContainEqual({
      from: "2026-12-05",
      to: "2026-12-31",
    });
  await expect(
    page.getByRole("img", { name: "Estimated cost per day from 5 Dec to 31 Dec" }),
  ).toBeVisible();

  await page.getByLabel("To", { exact: true }).fill("2026-12-10");
  await expect
    .poll(() => usageBodies)
    .toContainEqual({
      from: "2026-12-05",
      to: "2026-12-10",
    });
  await expect(
    page.getByRole("img", { name: "Estimated cost per day from 5 Dec to 10 Dec" }),
  ).toBeVisible();
  await expect(page.getByText(/5 Dec to 10 Dec 2026/)).toBeVisible();

  await page.getByRole("button", { name: "Show as table" }).click();
  const table = page.getByRole("table", { name: "Daily usage" });
  await expect(table).toBeVisible();
  await expect(page.getByRole("img", { name: /Estimated cost per day/ })).toHaveCount(0);
  await expect(table.getByRole("rowheader", { name: "5 Dec 2026" })).toBeVisible();
  const columnAlign = await table.evaluate((element) => {
    const headers = Array.from(element.querySelectorAll("thead th"));
    const cells = Array.from(element.querySelector("tbody tr")?.children ?? []);
    return headers.map((header, index) => ({
      heading: header.textContent?.trim() ?? "",
      head: getComputedStyle(header).textAlign,
      cell: cells[index] ? getComputedStyle(cells[index]).textAlign : null,
    }));
  });
  expect(columnAlign.length).toBeGreaterThan(0);
  for (const column of columnAlign) {
    expect(column.head, column.heading).toBe(column.cell);
  }
  const unknownRow = table.getByRole("row", { name: /10 Dec 2026/ });
  await expect(unknownRow).toContainText("price unknown");
  await expect(unknownRow).not.toContainText("$0");
  await page.getByRole("button", { name: "Show as charts" }).click();
  await expect(
    page.getByRole("img", { name: "Estimated cost per day from 5 Dec to 10 Dec" }),
  ).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("studiolo-usage-2026-12-05.csv");
  await expect
    .poll(() => exportBodies)
    .toContainEqual({
      from: "2026-12-05",
      to: "2026-12-10",
    });

  await page.setViewportSize({ width: 800, height: 900 });
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      down: root.scrollHeight - root.clientHeight,
      across: root.scrollWidth - root.clientWidth,
    };
  });
  expect(overflow.across).toBeLessThanOrEqual(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
