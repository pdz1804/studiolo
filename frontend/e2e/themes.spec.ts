import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. Every route is checked for
// colour contrast in each of the four themes; the chosen look is answered in the browser so the
// shared saved look is never changed. Screenshots go to test-results/themes for CI artifacts.
test.describe.configure({ mode: "serial" });

const SCREENS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "test-results", "themes");
const THEMES = ["oli", "nga", "la", "bang"] as const;
type Theme = (typeof THEMES)[number];

const DEFAULT_LOOK = {
  theme: "oli",
  ink: "tim",
  title_font: "hand",
  text_font: "sans",
  text_size: "m",
  spacing: "c",
  grid_paper: "on",
};

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const suffix = unique();
const seeded = {
  note: `Theme note ${suffix}`,
  task: `Theme task ${suffix}`,
  trashed: `Theme trashed ${suffix}`,
  memory: `Theme memory fact ${suffix}`,
  automation: `Theme automation ${suffix}`,
};

// biome-ignore lint/suspicious/noExplicitAny: the body and the reply are whatever the action says
async function act(page: Page, action: string, body: unknown): Promise<any> {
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
  return result.body;
}

// The shell scrolls inside .view, so a full-page shot of the document stops at the viewport.
// Grow the shell for the shot so the scrolled content is captured, then restore the layout.
const GROW_SHELL =
  ".app, .main { height: auto !important; } .view { height: auto !important; overflow: visible !important; }";

async function shot(page: Page, name: string) {
  mkdirSync(SCREENS_DIR, { recursive: true });
  const style = await page.addStyleTag({ content: GROW_SHELL });
  try {
    await page.screenshot({ path: join(SCREENS_DIR, `${name}.png`), fullPage: true });
  } finally {
    await style.evaluate((el) => (el as HTMLElement).remove());
  }
}

// The grid paper, margin rule, hover bridge and typing cursor are decoration; hide for the scan.
// The transparent full-card button covers card text without changing its colours; hiding it lets
// axe measure the contrast itself instead of leaving those nodes incomplete.
const SCAN_STYLE =
  ".view, .appearance-preview-paper { background-image: none !important; }" +
  " .view::before, .usage-card::before, .typing::after, .typing *::after { content: none !important; }" +
  " .card-open { display: none !important; }";

// Axe leaves color-contrast "incomplete" when it cannot resolve what sits behind the text, such
// as card text under a full-card transparent button. Check those nodes ourselves from computed
// styles: blend the text colour and any translucent backgrounds over the first opaque ancestor
// background, then compare with the WCAG ratio (4.5:1, or 3:1 for large text).
type ContrastNode = {
  target: (string | string[])[];
  html: string;
  failureSummary?: string;
};

type Rgba = [number, number, number, number];

async function manualContrastFailures(page: Page, nodes: ContrastNode[]): Promise<string[]> {
  if (nodes.length === 0) return [];
  return page.evaluate((items) => {
    const parse = (value: string): Rgba | null => {
      const match = /^rgba?\(([^)]+)\)$/.exec(value.trim());
      if (!match) return null;
      const raw = match[1];
      if (!raw) return null;
      const parts = raw
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number);
      const [r, g, b, a] = parts;
      if (r === undefined || g === undefined || b === undefined) return null;
      if ([r, g, b, a ?? 1].some(Number.isNaN)) return null;
      return [r, g, b, a ?? 1];
    };
    const blend = (top: Rgba, bottom: Rgba): Rgba => [
      top[0] * top[3] + bottom[0] * (1 - top[3]),
      top[1] * top[3] + bottom[1] * (1 - top[3]),
      top[2] * top[3] + bottom[2] * (1 - top[3]),
      1,
    ];
    const luminance = (color: Rgba) => {
      const channel = (value: number) => {
        const scaled = value / 255;
        return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
    };
    const contrast = (a: Rgba, b: Rgba) => {
      const first = luminance(a);
      const second = luminance(b);
      return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    };
    const resolve = (target: (string | string[])[]) => {
      let root: Document | ShadowRoot = document;
      let element: Element | null = null;
      for (const step of target) {
        for (const selector of Array.isArray(step) ? step : [step]) {
          element = root.querySelector(selector);
          if (!element) return null;
          root = element.shadowRoot ?? root;
        }
      }
      return element;
    };
    const background = (element: Element): Rgba | string => {
      const layers: Rgba[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const computed = getComputedStyle(node);
        if (computed.backgroundImage !== "none") {
          return "background is an image or gradient, cannot compute";
        }
        const parsed = parse(computed.backgroundColor);
        if (!parsed || parsed[3] === 0) continue;
        layers.push(parsed);
        if (parsed[3] >= 1) break;
      }
      let result: Rgba = [255, 255, 255, 1];
      for (const layer of layers.reverse()) {
        result = blend(layer, result);
      }
      return result;
    };
    const failures: string[] = [];
    for (const item of items) {
      const target = item.target.join(" ");
      const element = resolve(item.target);
      if (!element) {
        failures.push(`${target}: could not resolve the element for the contrast check`);
        continue;
      }
      const style = getComputedStyle(element);
      const text = parse(style.color);
      if (!text) {
        failures.push(`${target}: could not parse the computed text colour ${style.color}`);
        continue;
      }
      const base = background(element);
      if (typeof base === "string") {
        failures.push(`${target}: ${base}`);
        continue;
      }
      const foreground = text[3] < 1 ? blend(text, base) : text;
      const ratio = contrast(foreground, base);
      const size = Number.parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const required = large ? 3 : 4.5;
      if (ratio < required) {
        const shown = base
          .slice(0, 3)
          .map((part) => Math.round(part))
          .join(", ");
        failures.push(
          `${target}: contrast ${ratio.toFixed(2)}:1 is below ${required}:1 ` +
            `(${style.color} on rgb(${shown}))`,
        );
      }
    }
    return failures;
  }, nodes);
}

async function expectNoContrastViolations(page: Page, label: string) {
  const style = await page.addStyleTag({ content: SCAN_STYLE });
  try {
    const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
    const formatNode = (
      id: string,
      node: { target: unknown[]; html: string; failureSummary?: string },
    ) => `${id} ${node.target.join(" ")}: ${node.failureSummary ?? node.html}`;
    const violations = results.violations.flatMap((v) =>
      v.nodes.map((node) => formatNode(v.id, node)),
    );
    expect(violations, `${label} axe violations`).toEqual([]);

    const otherIncomplete = results.incomplete
      .filter((v) => v.id !== "color-contrast")
      .flatMap((v) => v.nodes.map((node) => formatNode(v.id, node)));
    expect(otherIncomplete, `${label} axe incomplete (not colour contrast)`).toEqual([]);

    const contrastNodes = results.incomplete
      .filter((v) => v.id === "color-contrast")
      .flatMap((v) => v.nodes);
    const contrastFailures = await manualContrastFailures(page, contrastNodes);
    expect(contrastFailures, `${label} manual colour contrast`).toEqual([]);
  } finally {
    await style.evaluate((el) => (el as HTMLElement).remove());
  }
}

const SCREENS = [
  {
    id: "today",
    path: "/today",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
      await expect(page.getByRole("list", { name: "Weekly goals" })).toBeVisible();
      const strip = page.getByRole("list", { name: "Week strip" });
      await expect(strip.locator("time")).toHaveCount(7);
      // Stubbed by the theme test, so the muted "unknown" style is on screen for the scan.
      await expect(strip.locator(".today-strip-value.unknown").first()).toBeVisible();
      await expect(page.locator(".today-next")).not.toContainText("Loading what is waiting");
    },
  },
  {
    id: "library",
    path: "/library",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "All notes" })).toBeVisible();
      await expect(page.getByRole("button", { name: new RegExp(seeded.note) })).toBeVisible();
    },
  },
  {
    id: "board",
    path: "/board",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Board", level: 1 })).toBeVisible();
      await expect(page.locator("li.card", { hasText: seeded.task })).toBeVisible();
    },
  },
  {
    id: "trash",
    path: "/trash",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Trash", level: 1 })).toBeVisible();
      await expect(page.locator("tr", { hasText: seeded.trashed })).toBeVisible();
    },
  },
  {
    id: "settings-models",
    path: "/settings",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
      await expect(page.getByRole("list", { name: "Model profiles" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Who does what" })).toBeVisible();
    },
  },
  {
    id: "settings-appearance",
    path: "/settings/appearance",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Appearance", level: 2 })).toBeVisible();
      await expect(page.getByRole("button", { name: /Dark, for the evening/ })).toBeVisible();
    },
  },
  {
    id: "settings-memory",
    path: "/settings/memory",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Memory", level: 2 })).toBeVisible();
      await expect(page.getByText(seeded.memory, { exact: true })).toBeVisible();
    },
  },
  {
    id: "settings-agents",
    path: "/settings/agents",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Agents & tools", level: 2 })).toBeVisible();
      await expect(page.getByRole("list", { name: "Tools", exact: true })).toBeVisible();
    },
  },
  {
    id: "settings-usage",
    path: "/settings/usage",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Usage & budget", level: 2 })).toBeVisible();
      await expect(page.getByRole("button", { name: "Download CSV" })).toBeVisible();
    },
  },
  {
    id: "settings-storage",
    path: "/settings/storage",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Storage & search", level: 2 })).toBeVisible();
      await expect(page.getByRole("button", { name: "Back up" })).toBeVisible();
      await expect(page.getByRole("switch", { name: "Search notes by meaning" })).toBeVisible();
    },
  },
  {
    id: "settings-browser",
    path: "/settings/browser",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Browser", level: 2 })).toBeVisible();
      await expect(page.getByRole("link", { name: "Save to Studiolo" })).toBeVisible();
    },
  },
  {
    id: "settings-about",
    path: "/settings/about",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "About", level: 2 })).toBeVisible();
      await expect(page.getByRole("link", { name: "GitHub repository" })).toBeVisible();
    },
  },
  {
    id: "agents",
    path: "/agents",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Agents & skills", level: 1 })).toBeVisible();
      await expect(page.locator(".item-row").first()).toBeVisible();
    },
  },
  {
    id: "automations",
    path: "/automations",
    ready: async (page: Page) => {
      await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible();
      await expect(page.locator(".item-row", { hasText: seeded.automation })).toBeVisible();
    },
  },
] as const;

const USAGE = {
  context_tokens: 4200,
  context_window: 10000,
  compact_at: 7000,
  provider: "openai",
  model: "gpt-e2e",
  cost_usd: 0.035,
  priced_runs: 3,
  unpriced_runs: 1,
  cost_note: null,
  summary: "The first messages covered what ownership means and how borrowing works.",
  summary_messages: 4,
};

async function scanChat(page: Page, theme: Theme) {
  await page.route("**/api/actions/chat.threads.usage", (route) => route.fulfill({ json: USAGE }));
  let releaseStream = () => {};
  const streamHeld = new Promise<void>((resolve) => {
    releaseStream = resolve;
  });
  await page.route("**/api/chat/*/stream*", async (route) => {
    await streamHeld;
    await route.abort().catch(() => undefined);
  });
  try {
    await page.goto("/chat");
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const ring = page.locator(".send-group").getByRole("button", { name: "Context usage" });
    await expect(ring).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    // Hold the answer request so the queue shows while the answer is still being written.
    const box = page.getByRole("combobox", { name: "Message" });
    await box.fill("What does ownership mean?");
    await box.press("Enter");
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await box.fill("Queued follow-up");
    await box.press("Enter");
    const queue = page.getByRole("region", { name: "Queued messages" });
    await expect(queue).toBeVisible();
    await expect(queue).toContainText("Queued follow-up");

    // Hover the context ring to keep its card open beside the queue.
    await ring.hover();
    const card = page.locator(".context-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Context: 4,200 of 10,000 tokens");
    await page.evaluate(() => document.fonts.ready);
    await shot(page, `${theme}-chat`);
    // The shell grows for the shot; hover again so the card is open where axe scans after the restore.
    await ring.hover();
    await expect(card).toBeVisible();
    await expectNoContrastViolations(page, `${theme} chat: ring, hover card and queue`);
  } finally {
    releaseStream();
    await page.unroute("**/api/chat/*/stream*").catch(() => undefined);
    await page.unroute("**/api/actions/chat.threads.usage").catch(() => undefined);
  }
}

test("seed content for every screen", async ({ page }) => {
  await page.goto("/library");
  const note = await act(page, "library.notes.create", {
    title: seeded.note,
    body: "# Theme check\n\nThe quick brown fox jumps over the lazy dog.",
    tags: ["theme", "contrast"],
  });
  expect(note.id).toBeTruthy();
  await act(page, "board.tasks.create", {
    title: seeded.task,
    description: "Check every screen in every theme.",
    column: "todo",
  });
  await act(page, "memory.add", { text: seeded.memory });
  await act(page, "automations.save", {
    name: seeded.automation,
    kind: "cron",
    cron: "0 8 * * *",
    agent_id: "studiolo",
    prompt: "Summarize today's notes.",
  });
  const trashed = await act(page, "library.notes.create", {
    title: seeded.trashed,
    body: "A note waiting in the Trash.",
  });
  await act(page, "library.notes.delete", { id: trashed.id });
});

for (const theme of THEMES) {
  test(`${theme}: every screen has no colour contrast violation`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/actions/settings.appearance.get", (route) =>
      route.fulfill({ json: { ...DEFAULT_LOOK, theme } }),
    );
    // Other specs write to the shared Board; hold its live event stream so their writes cannot
    // re-render the screen between axe's analysis and the manual check of incomplete nodes.
    await page.route("**/api/events", () => new Promise<void>(() => {}));
    // A healthy backend has every number that is expected, so drop one of today's to scan the
    // style that says it is missing.
    await page.route("**/api/actions/library.week.get", async (route) => {
      const response = await route.fetch();
      const week = (await response.json()) as {
        week_strip: { drafts_waiting: number | null }[];
      };
      for (const day of week.week_strip) day.drafts_waiting = null;
      await route.fulfill({ response, json: week });
    });
    for (const screen of SCREENS) {
      await page.goto(screen.path);
      await screen.ready(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      await shot(page, `${theme}-${screen.id}`);
      await expectNoContrastViolations(page, `${theme} ${screen.id}`);
    }
    await scanChat(page, theme);
  });
}
