import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetStatus } from "../../api/actions";
import type { UsageDay } from "../../api/generated";
import { type Handler, renderWithProviders, stubApi } from "../../test/api-stub";
import { KindBarChart } from "./usage-charts";
import { UsagePage } from "./usage-page";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const mutable = URL as unknown as Record<string, unknown>;
  delete mutable.createObjectURL;
  delete mutable.revokeObjectURL;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.ink;
});

const totals = (over: Record<string, unknown> = {}) => ({
  runs: 6,
  input_tokens: 2000,
  output_tokens: 500,
  tokens: 2500,
  cost_usd: 0.12,
  priced_runs: 2,
  left_out_runs: 2,
  price_unknown_runs: 1,
  before_cost_tracking_runs: 1,
  local_runs: 1,
  ...over,
});

const day = (
  date: string,
  over: Record<string, unknown>,
  kinds: Array<[string, number]>,
  newNotes: number,
) => ({
  ...totals({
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
    ...over,
  }),
  date,
  by_kind: kinds.map(([kind, tokens]) => ({ kind, tokens })),
  new_notes: newNotes,
});

const REPORT = {
  period: "month",
  start: "2026-12-01T00:00:00+00:00",
  end: "2027-01-01T00:00:00+00:00",
  previous_start: "2026-11-01T00:00:00+00:00",
  previous_end: "2026-12-01T00:00:00+00:00",
  totals: totals(),
  previous_totals: totals({
    runs: 3,
    input_tokens: 800,
    output_tokens: 200,
    tokens: 1000,
    cost_usd: 0.06,
    priced_runs: 1,
    left_out_runs: 1,
    price_unknown_runs: 1,
    before_cost_tracking_runs: 0,
    local_runs: 0,
  }),
  previous_new_notes: 5,
  daily: [
    day(
      "2026-12-01",
      {
        runs: 2,
        input_tokens: 1000,
        output_tokens: 200,
        tokens: 1200,
        cost_usd: 0.04,
        priced_runs: 2,
      },
      [
        ["chat", 900],
        ["capture", 300],
      ],
      2,
    ),
    day(
      "2026-12-02",
      {
        runs: 1,
        input_tokens: 700,
        output_tokens: 100,
        tokens: 800,
        cost_usd: 0.1,
        priced_runs: 1,
      },
      [
        ["chat", 500],
        ["automation", 200],
        ["summary", 100],
      ],
      1,
    ),
    day(
      "2026-12-03",
      {
        runs: 1,
        input_tokens: 400,
        output_tokens: 100,
        tokens: 500,
        left_out_runs: 1,
        price_unknown_runs: 1,
      },
      [["chat", 500]],
      0,
    ),
    day("2026-12-04", {}, [], 0),
    day(
      "2026-12-05",
      {
        runs: 1,
        input_tokens: 300,
        output_tokens: 100,
        tokens: 400,
        cost_usd: 0.02,
        priced_runs: 1,
      },
      [["other", 400]],
      0,
    ),
  ],
  by_kind: [
    { ...totals({ runs: 4, input_tokens: 1600, output_tokens: 400, tokens: 2000 }), kind: "chat" },
    {
      ...totals({ runs: 2, input_tokens: 400, output_tokens: 100, tokens: 500 }),
      kind: "automation",
    },
  ],
  by_model: [
    {
      ...totals({
        runs: 2,
        input_tokens: 1600,
        output_tokens: 400,
        tokens: 2000,
        left_out_runs: 0,
        price_unknown_runs: 0,
        before_cost_tracking_runs: 0,
        local_runs: 0,
      }),
      provider: "openai",
      model: "gpt-4o",
      profiles: ["fast"],
    },
    {
      ...totals({
        runs: 1,
        input_tokens: 200,
        output_tokens: 100,
        tokens: 300,
        cost_usd: null,
        priced_runs: 0,
        left_out_runs: 1,
        price_unknown_runs: 1,
        before_cost_tracking_runs: 0,
        local_runs: 0,
      }),
      provider: "openai_compatible",
      model: "custom-model",
      profiles: ["deep"],
    },
    {
      ...totals({
        runs: 1,
        input_tokens: 100,
        output_tokens: 0,
        tokens: 100,
        cost_usd: null,
        priced_runs: 0,
        left_out_runs: 0,
        price_unknown_runs: 0,
        before_cost_tracking_runs: 0,
        local_runs: 1,
      }),
      provider: "ollama",
      model: "llama3",
      profiles: ["offline"],
    },
    {
      ...totals({
        runs: 1,
        input_tokens: 100,
        output_tokens: 0,
        tokens: 100,
        cost_usd: null,
        priced_runs: 0,
        left_out_runs: 1,
        price_unknown_runs: 0,
        before_cost_tracking_runs: 1,
        local_runs: 0,
      }),
      provider: "anthropic",
      model: "claude-old",
      profiles: ["fast"],
    },
  ],
  dearest_chats: [
    {
      ...totals({
        runs: 3,
        input_tokens: 1500,
        output_tokens: 300,
        tokens: 1800,
        left_out_runs: 1,
        price_unknown_runs: 1,
        before_cost_tracking_runs: 0,
        local_runs: 0,
      }),
      thread_id: "t1",
      title: "SQLite WAL",
    },
    {
      ...totals({
        runs: 1,
        input_tokens: 200,
        output_tokens: 100,
        tokens: 300,
        cost_usd: null,
        priced_runs: 0,
        left_out_runs: 1,
        price_unknown_runs: 1,
        before_cost_tracking_runs: 0,
        local_runs: 0,
      }),
      thread_id: "t2",
      title: "Rust",
    },
  ],
  notes_by_writer: [
    { writer: "owner", notes: 3 },
    { writer: "app_agent", notes: 1 },
    { writer: "outside_agent", notes: 2 },
    { writer: "import", notes: 4 },
    { writer: "unknown", notes: 1 },
  ],
};

const BUDGET: BudgetStatus = {
  kind: "money",
  limit: 10,
  level: "warning",
  used_usd: 8.5,
  used_tokens: 5000,
  percent: 85,
  priced_runs: 2,
  left_out_runs: 2,
  price_unknown_runs: 1,
  before_cost_tracking_runs: 1,
  local_runs: 0,
  month: "2026-12",
  month_start: "2026-12-01T00:00:00+00:00",
  month_end: "2027-01-01T00:00:00+00:00",
  allowed: false,
  note: "Money budget cannot count 2 runs with unknown cost; a token budget counts them.",
};

const EXPORT = {
  filename: "studiolo-usage-month-2026-12-21.csv",
  content_type: "text/csv; charset=utf-8",
  content: "time,kind,model,tokens,cost\n2026-12-21T10:00:00.000+00:00,chat,gpt-4o,2500,0.12\n",
  runs: 6,
};

function localIso(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(iso: string, delta: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + delta);
  return localIso(date);
}

function rangeReport(body: unknown) {
  const query = body as { period?: string; from?: string; to?: string };
  const from = query.from ?? query.to;
  const to = query.to ?? query.from;
  if (!from || !to) return REPORT;
  const daily = [];
  for (let date = from; date <= to && daily.length < 400; date = addDays(date, 1)) {
    daily.push(
      day(
        date,
        {
          runs: 1,
          input_tokens: 80,
          output_tokens: 20,
          tokens: 100,
          cost_usd: 0.01,
          priced_runs: 1,
        },
        [["chat", 100]],
        0,
      ),
    );
  }
  return {
    ...REPORT,
    period: null,
    start: `${from}T00:00:00+00:00`,
    end: `${addDays(to, 1)}T00:00:00+00:00`,
    daily,
  };
}

function shortDate(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${day} ${months[(month ?? 1) - 1]}`;
}

function start(
  routes: Record<string, Handler> = {},
  overrides: {
    report?: typeof REPORT;
    budget?: BudgetStatus;
  } = {},
) {
  const calls = stubApi({
    "settings.usage.get": (body) => {
      const period = (body as { period: string }).period;
      if (period === "week") {
        return {
          ...(overrides.report ?? REPORT),
          period,
          totals: totals({
            runs: 9,
            input_tokens: 8000,
            output_tokens: 1000,
            tokens: 9000,
          }),
        };
      }
      return overrides.report ?? REPORT;
    },
    "settings.usage.export": () => EXPORT,
    "settings.budget.get": () => overrides.budget ?? BUDGET,
    "settings.budget.set": (body) => ({
      ...(overrides.budget ?? BUDGET),
      ...(body as object),
    }),
    "settings.budget.allow": (body) => ({
      ...(overrides.budget ?? BUDGET),
      ...(body as object),
    }),
    ...routes,
  });
  renderWithProviders(<UsagePage />);
  return calls;
}

function cssVarBlocks(css: string): Array<{ selector: string; vars: Record<string, string> }> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: Array<{ selector: string; vars: Record<string, string> }> = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]?.trim() ?? "";
    const vars: Record<string, string> = {};
    for (const declaration of (match[2] ?? "").split(";")) {
      const colon = declaration.indexOf(":");
      if (colon === -1) continue;
      const property = declaration.slice(0, colon).trim();
      if (property.startsWith("--")) {
        vars[property] = declaration.slice(colon + 1).trim();
      }
    }
    blocks.push({ selector, vars });
  }
  return blocks;
}

describe("UsagePage", () => {
  it("shows totals, splits, dearest chats, estimates and cost notes", async () => {
    start();
    expect(await screen.findByRole("heading", { name: "Usage & budget" })).toBeInTheDocument();

    const month = await screen.findByRole("region", { name: "This month" });
    expect(month.querySelector(".usage-panel.usage-totals")).not.toBeNull();
    expect(document.querySelector(".usage-card")).toBeNull();
    expect(within(month).getByText("2,000 in and 500 out, in 6 runs")).toBeInTheDocument();
    expect(
      within(month).getByText(
        "Leaves out 2 runs from the estimate: 1 price unknown, 1 before cost tracking.",
      ),
    ).toBeInTheDocument();
    expect(within(month).getByText("1 run local, no charge.")).toBeInTheDocument();

    const writers = screen.getByRole("list", { name: "New notes by writer" });
    for (const label of [
      "You",
      "An agent in the app",
      "An outside agent",
      "Folder import",
      "Unknown writer",
    ]) {
      expect(within(writers).getByText(label)).toBeInTheDocument();
    }
    const outsideRow = within(writers).getByText("An outside agent").closest("li");
    expect(outsideRow).toHaveTextContent("2 notes");
    expect(
      screen.getByText(/Notes with no recorded writer are counted as unknown, not guessed\./),
    ).toBeVisible();

    const kinds = screen.getByRole("list", { name: "Usage by kind of work" });
    expect(within(kinds).getByText("Chat")).toBeInTheDocument();
    expect(within(kinds).getByText("Automations")).toBeInTheDocument();
    expect(within(kinds).getAllByText("estimate").length).toBeGreaterThan(0);

    const models = screen.getByRole("list", { name: "Usage by model" });
    const openaiRow = within(models).getByText("OpenAI · gpt-4o").closest("li");
    if (!openaiRow) throw new Error("missing OpenAI row");
    expect(openaiRow).toHaveTextContent("$0.1200");
    expect(within(openaiRow).getByText("estimate")).toBeInTheDocument();

    const customRow = within(models)
      .getByText(/OpenAI-compatible server · custom-model/)
      .closest("li");
    if (!customRow) throw new Error("missing custom address row");
    const priceUnknown = within(customRow).getByRole("link", { name: "price unknown" });
    expect(priceUnknown).toHaveAttribute("href", "/settings");
    expect(customRow).toHaveTextContent("deep");

    const ollamaRow = within(models).getByText("Ollama · llama3").closest("li");
    if (!ollamaRow) throw new Error("missing Ollama row");
    expect(ollamaRow).toHaveTextContent("local, no charge");

    const oldRow = within(models).getByText("Anthropic · claude-old").closest("li");
    if (!oldRow) throw new Error("missing old runs row");
    expect(oldRow).toHaveTextContent("before cost tracking");

    const chats = screen.getByRole("list", { name: "Dearest chats" });
    expect(within(chats).getByText("SQLite WAL")).toBeInTheDocument();
    expect(within(chats).getByText("Rust")).toBeInTheDocument();
    expect(within(chats).getByText("1,800")).toBeInTheDocument();
    const num = within(chats).getByText("1,800").closest(".usage-num");
    expect(num).toHaveTextContent("1,800 tokens");
    expect(num?.querySelector("[aria-hidden='true']")).toBeNull();

    const used = await screen.findByText("$8.50");
    expect(used.closest(".usage-amount, .usage-cost")).toHaveTextContent("estimate");

    const amounts = Array.from(document.querySelectorAll("b")).filter((node) =>
      /^\$[\d.]+$/.test(node.textContent ?? ""),
    );
    expect(amounts.length).toBeGreaterThan(0);
    for (const amount of amounts) {
      expect(amount.closest(".usage-amount, .usage-cost")).toHaveTextContent("estimate");
    }
  });

  it("says no new notes were written in the period", async () => {
    start({}, { report: { ...REPORT, notes_by_writer: [] } });
    const writers = await screen.findByRole("list", { name: "New notes by writer" });
    expect(within(writers).getByText("No new notes in this period.")).toBeInTheDocument();
  });

  it("switches the period and asks for that period's totals", async () => {
    const calls = start();
    await screen.findByRole("region", { name: "This month" });
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { period: "week" },
      }),
    );
    const week = await screen.findByRole("region", { name: "This week" });
    expect(within(week).getByText("8,000 in and 1,000 out, in 9 runs")).toBeInTheDocument();
  });

  it("saves the budget in money or tokens and shows the unknown-cost note", async () => {
    const calls = start();
    await screen.findByRole("heading", { name: "Monthly budget" });
    expect(document.querySelector(".usage-panel.usage-budget")).not.toBeNull();
    const kind = await screen.findByLabelText("Budget in");
    const limit = await screen.findByLabelText("Monthly limit in US dollars");
    await waitFor(() => expect(limit).toBeEnabled());
    expect(kind).toHaveValue("money");
    expect(screen.getByText(/Money budget cannot count 2 runs with unknown cost/)).toBeVisible();
    expect(screen.getByText(/85% used/)).toBeInTheDocument();

    fireEvent.change(limit, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.budget.set")).toContainEqual({
        action: "settings.budget.set",
        body: { kind: "money", limit: 25 },
      }),
    );

    fireEvent.change(kind, { target: { value: "tokens" } });
    const tokenLimit = screen.getByLabelText("Monthly limit in tokens");
    fireEvent.change(tokenLimit, { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.budget.set")).toContainEqual({
        action: "settings.budget.set",
        body: { kind: "tokens", limit: 500000 },
      }),
    );
    await waitFor(() =>
      expect(document.querySelector(".usage-budget-used")?.textContent).toContain(
        "of 500,000 tokens",
      ),
    );
  });

  it("says no limit is set when the budget is off", async () => {
    start(
      {},
      {
        budget: {
          ...BUDGET,
          limit: 0,
          level: "ok",
          used_usd: 0.0044,
          percent: null,
          note: null,
        },
      },
    );
    await screen.findByRole("heading", { name: "Monthly budget" });
    await waitFor(() =>
      expect(document.querySelector(".usage-budget-used")?.textContent).toBe(
        "$0.0044 estimate this month, no limit set",
      ),
    );
  });

  it("toggles Allow until the end of the month", async () => {
    let allowed = false;
    const calls = start({
      "settings.budget.allow": (body) => {
        allowed = (body as { allowed: boolean }).allowed;
        return { ...BUDGET, allowed };
      },
    });
    const toggle = await screen.findByRole("switch", {
      name: "Allow until the end of the month",
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.budget.allow")).toContainEqual({
        action: "settings.budget.allow",
        body: { allowed: true },
      }),
    );
    await waitFor(() => expect(toggle).toBeChecked());

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.budget.allow")).toContainEqual({
        action: "settings.budget.allow",
        body: { allowed: false },
      }),
    );
  });

  it("keeps unsaved budget edits when the allow switch updates the status", async () => {
    start({
      "settings.budget.allow": (body) => ({
        ...BUDGET,
        allowed: (body as { allowed: boolean }).allowed,
      }),
    });
    const limit = await screen.findByLabelText("Monthly limit in US dollars");
    await waitFor(() => expect(limit).toBeEnabled());
    fireEvent.change(limit, { target: { value: "25" } });

    fireEvent.click(screen.getByRole("switch", { name: "Allow until the end of the month" }));
    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: "Allow until the end of the month" }),
      ).toBeChecked(),
    );
    expect(limit).toHaveValue(25);
  });

  it("draws cost over time and tokens by kind, then switches to the table view", async () => {
    start();
    const month = await screen.findByRole("region", { name: "This month" });
    const costChart = await screen.findByRole("img", {
      name: "Estimated cost per day from 1 Dec to 5 Dec",
    });
    expect(costChart).toHaveClass("usage-chart-svg", "usage-chart-cost");
    expect(costChart.querySelectorAll("circle")).toHaveLength(3);
    expect(costChart.querySelectorAll("path.usage-chart-line").length).toBeGreaterThan(0);
    expect(within(month).getByText("5 Dec: $0.0200 estimate")).toBeInTheDocument();
    expect(
      within(month).getByText(
        "Days whose cost is unknown or from before cost tracking are left out, never drawn as $0.",
      ),
    ).toBeInTheDocument();

    const kindsChart = within(month).getByRole("img", {
      name: "Tokens by kind of work per day from 1 Dec to 5 Dec",
    });
    expect(kindsChart.querySelectorAll(".usage-bar-seg").length).toBe(7);
    const legend = within(month).getByRole("list", { name: "Kind of work legend" });
    for (const label of ["Chat", "Automations", "Captures", "Summaries", "Other"]) {
      expect(within(legend).getByText(label)).toBeInTheDocument();
    }
    expect(within(month).getByText("5 Dec: other 400")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    const table = await screen.findByRole("table", { name: "Daily usage" });
    expect(screen.queryByRole("img", { name: /Estimated cost per day/ })).toBeNull();
    expect(within(table).getByText("5 Dec 2026")).toBeInTheDocument();
    const unknownRow = within(table).getByText("3 Dec 2026").closest("tr");
    expect(unknownRow).toHaveTextContent("price unknown");
    expect(unknownRow).not.toHaveTextContent("$0");
    const emptyRow = within(table).getByText("4 Dec 2026").closest("tr");
    expect(emptyRow).toHaveTextContent("no runs");
    expect(emptyRow).not.toHaveTextContent("$0.00");

    fireEvent.click(screen.getByRole("button", { name: "Show as charts" }));
    expect(
      await screen.findByRole("img", { name: "Estimated cost per day from 1 Dec to 5 Dec" }),
    ).toBeInTheDocument();
  });

  it("changes the charts and CSV range with presets and from and to dates", async () => {
    const calls = start({
      "settings.usage.get": rangeReport,
      "settings.usage.export": () => EXPORT,
    });
    await screen.findByRole("region", { name: "This month" });
    const fromInput = screen.getByLabelText("From");
    const toInput = screen.getByLabelText("To");
    await waitFor(() => expect(fromInput).toHaveValue("2026-12-01"));
    expect(toInput).toHaveValue("2026-12-31");

    const today = localIso(new Date());
    for (const preset of [
      { label: "30 days", days: 30 },
      { label: "90 days", days: 90 },
      { label: "7 days", days: 7 },
    ]) {
      fireEvent.click(screen.getByRole("button", { name: preset.label }));
      const from = addDays(today, -(preset.days - 1));
      await waitFor(() =>
        expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
          action: "settings.usage.get",
          body: { from, to: today },
        }),
      );
      await waitFor(() => expect(fromInput).toHaveValue(from));
      expect(toInput).toHaveValue(today);
      expect(screen.getByRole("button", { name: preset.label })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(
        await screen.findByRole("img", {
          name: `Estimated cost per day from ${shortDate(from)} to ${shortDate(today)}`,
        }),
      ).toBeInTheDocument();
    }
    expect(await screen.findByRole("heading", { name: "Chosen dates" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "This year" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { period: "year" },
      }),
    );
    await waitFor(() => expect(fromInput).toHaveValue("2026-12-01"));
    expect(screen.getByRole("button", { name: "This year" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { period: "month" },
      }),
    );

    fireEvent.change(fromInput, { target: { value: "2026-12-05" } });
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { from: "2026-12-05", to: "2026-12-31" },
      }),
    );
    await waitFor(() => expect(fromInput).toHaveValue("2026-12-05"));

    fireEvent.change(toInput, { target: { value: "2026-12-10" } });
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { from: "2026-12-05", to: "2026-12-10" },
      }),
    );
    await waitFor(() => expect(toInput).toHaveValue("2026-12-10"));
    expect(screen.getByText(/5 Dec to 10 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "This month" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      await screen.findByRole("img", { name: "Estimated cost per day from 5 Dec to 10 Dec" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Tokens by kind of work per day from 5 Dec to 10 Dec" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    const table = await screen.findByRole("table", { name: "Daily usage" });
    expect(within(table).getByText("5 Dec 2026")).toBeInTheDocument();
    expect(within(table).getByText("10 Dec 2026")).toBeInTheDocument();
    expect(within(table).queryByText("4 Dec 2026")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show as charts" }));

    const createObjectURL = vi.fn((_blob: Blob) => "blob:usage-csv");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.export")).toContainEqual({
        action: "settings.usage.export",
        body: { from: "2026-12-05", to: "2026-12-10" },
      }),
    );
    await waitFor(() => expect(click).toHaveBeenCalled());
  });

  it("labels tiny cost ticks with their real value", async () => {
    const tiny = {
      ...REPORT,
      start: "2026-12-01T00:00:00+00:00",
      end: "2026-12-03T00:00:00+00:00",
      daily: [
        day(
          "2026-12-01",
          {
            runs: 1,
            input_tokens: 80,
            output_tokens: 20,
            tokens: 100,
            cost_usd: 0.00045,
            priced_runs: 1,
          },
          [["chat", 100]],
          0,
        ),
        day(
          "2026-12-02",
          {
            runs: 1,
            input_tokens: 80,
            output_tokens: 20,
            tokens: 100,
            cost_usd: 0.00045,
            priced_runs: 1,
          },
          [["chat", 100]],
          0,
        ),
      ],
    };
    start({}, { report: tiny as unknown as typeof REPORT });
    const chart = await screen.findByRole("img", {
      name: "Estimated cost per day from 1 Dec to 2 Dec",
    });
    const ticks = Array.from(chart.querySelectorAll(".usage-chart-axis"))
      .map((node) => node.textContent ?? "")
      .filter((text) => text.startsWith("$"));
    expect(ticks).toEqual(["$0", "$0.00025", "$0.0005"]);
  });

  it("breaks the cost line around days with no known cost", async () => {
    const priced = {
      runs: 1,
      input_tokens: 80,
      output_tokens: 20,
      tokens: 100,
      cost_usd: 0.04,
      priced_runs: 1,
    };
    const gapped = {
      ...REPORT,
      start: "2026-12-01T00:00:00+00:00",
      end: "2026-12-06T00:00:00+00:00",
      daily: [
        day("2026-12-01", priced, [["chat", 100]], 0),
        day("2026-12-02", { ...priced, cost_usd: 0.06 }, [["chat", 100]], 0),
        day("2026-12-03", { runs: 1, tokens: 100, input_tokens: 80, output_tokens: 20 }, [], 0),
        day("2026-12-04", { ...priced, cost_usd: 0.03 }, [["chat", 100]], 0),
        day("2026-12-05", { ...priced, cost_usd: 0.05 }, [["chat", 100]], 0),
      ],
    };
    start({}, { report: gapped as unknown as typeof REPORT });
    const chart = await screen.findByRole("img", {
      name: "Estimated cost per day from 1 Dec to 5 Dec",
    });
    expect(chart.querySelectorAll("circle")).toHaveLength(4);
    const lines = Array.from(chart.querySelectorAll("path.usage-chart-line"));
    expect(lines).toHaveLength(2);
    const unknownX = 54 + (2 / 4) * (640 - 54 - 14);
    for (const line of lines) {
      expect(line.getAttribute("d")).not.toContain(` ${unknownX}`);
    }
  });

  it("labels a single-day chart at the centre and promotes rounded compact numbers", async () => {
    const single = {
      ...REPORT,
      start: "2026-12-01T00:00:00+00:00",
      end: "2026-12-02T00:00:00+00:00",
      daily: [
        day(
          "2026-12-01",
          {
            runs: 1,
            input_tokens: 999_999,
            output_tokens: 0,
            tokens: 999_999,
            cost_usd: 0.05,
            priced_runs: 1,
          },
          [["chat", 999_999]],
          0,
        ),
      ],
    };
    start({}, { report: single as unknown as typeof REPORT });
    const cost = await screen.findByRole("img", { name: "Estimated cost per day on 1 Dec" });
    const dateLabel = Array.from(cost.querySelectorAll(".usage-chart-axis")).find(
      (node) => node.textContent === "1 Dec",
    );
    expect(dateLabel).toHaveAttribute("text-anchor", "middle");
    expect(Number(dateLabel?.getAttribute("x"))).toBe((54 + 54 + 572) / 2);
    expect(
      (await screen.findByRole("img", { name: "Tokens by kind of work per day on 1 Dec" })).closest(
        ".usage-chart-wrap",
      )?.textContent,
    ).toContain("1 Dec: chat 1M");
  });

  it("gives every work kind a fixed distinct colour in every theme and ink", () => {
    const settingsDir = dirname(fileURLToPath(import.meta.url));
    const srcDir = join(settingsDir, "..", "..");
    const themeBlocks = cssVarBlocks(readFileSync(join(srcDir, "ui", "tokens.css"), "utf8"));
    const usageBlocks = cssVarBlocks(readFileSync(join(settingsDir, "usage.css"), "utf8"));
    const kinds = ["chat", "automation", "capture", "summary", "other"];
    const kindVars: Record<string, string> = {};
    for (const block of usageBlocks) {
      for (const kind of kinds) {
        if (block.selector === `.usage-kind-${kind}` && block.vars["--usage-kind"]) {
          kindVars[kind] = block.vars["--usage-kind"];
        }
      }
    }
    expect(Object.keys(kindVars)).toHaveLength(kinds.length);
    const sample = [
      day("2026-12-01", { runs: 1, tokens: 100 }, [["chat", 100]], 0),
    ] as unknown as UsageDay[];

    for (const theme of ["oli", "nga", "la", "bang"]) {
      for (const ink of ["tim", "xanh", "la"]) {
        let tokens: Record<string, string> = {};
        for (const block of themeBlocks) {
          const inkMatch = /\[data-ink="([a-z]+)"\]/.exec(block.selector);
          if (inkMatch) {
            if (inkMatch[1] !== ink) continue;
            const blockTheme = /\[data-theme="([a-z]+)"\]/.exec(block.selector)?.[1];
            if (blockTheme && blockTheme !== theme) continue;
            tokens = { ...tokens, ...block.vars };
            continue;
          }
          if (!block.selector.includes(`[data-theme="${theme}"]`)) continue;
          tokens = { ...tokens, ...block.vars };
        }

        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.ink = ink;
        const view = render(<KindBarChart daily={sample} />);
        expect(view.container.querySelectorAll(".usage-swatch")).toHaveLength(kinds.length);
        const colours = Object.entries(kindVars).map(([kind, value]) => {
          let resolved = value;
          for (let depth = 0; depth < 5; depth += 1) {
            const name = /^var\((--[a-z0-9-]+)\)$/.exec(resolved)?.[1];
            if (!name) break;
            resolved = tokens[name] ?? "";
          }
          return [kind, resolved] as const;
        });
        view.unmount();

        for (const [kind, colour] of colours) {
          expect(colour, `${theme}/${ink} ${kind}`).toMatch(/^#[0-9a-f]{6}$/i);
        }
        expect(
          new Set(colours.map(([, colour]) => colour.toLowerCase())).size,
          `${theme}/${ink}: ${JSON.stringify(colours)}`,
        ).toBe(kinds.length);
      }
    }
  });

  it("keeps cleared dates on the shown report and follows a later date change", async () => {
    const createObjectURL = vi.fn((_blob: Blob) => "blob:usage-csv");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const calls = start({
      "settings.usage.get": rangeReport,
      "settings.usage.export": () => EXPORT,
    });
    await screen.findByRole("region", { name: "This month" });
    const fromInput = screen.getByLabelText("From");
    const toInput = screen.getByLabelText("To");
    await waitFor(() => expect(fromInput).toHaveValue("2026-12-01"));
    expect(toInput).toHaveValue("2026-12-31");

    fireEvent.change(fromInput, { target: { value: "" } });
    await waitFor(() => expect(fromInput).toHaveValue("2026-12-01"));
    expect(screen.getByRole("heading", { name: "This month" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.export")).toContainEqual({
        action: "settings.usage.export",
        body: { period: "month" },
      }),
    );

    fireEvent.change(toInput, { target: { value: "2026-12-10" } });
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.get")).toContainEqual({
        action: "settings.usage.get",
        body: { from: "2026-12-01", to: "2026-12-10" },
      }),
    );
  });

  it("compares with the previous period and never shows unknown cost as zero", async () => {
    start();
    const month = await screen.findByRole("region", { name: "This month" });
    const costStat = await within(month).findByRole("region", { name: "Estimated cost" });
    expect(costStat).toHaveTextContent("+100% on the previous period");
    const runsStat = within(month).getByRole("region", { name: "Runs" });
    expect(runsStat).toHaveTextContent("+100% on the previous period");
    const notesStat = within(month).getByRole("region", { name: "New notes" });
    expect(notesStat).toHaveTextContent("11");
    expect(notesStat).toHaveTextContent("+120% on the previous period");
  });

  it("never shows an unknown cost as zero", async () => {
    const unknownTotals = totals({
      runs: 2,
      input_tokens: 400,
      output_tokens: 100,
      tokens: 500,
      cost_usd: null,
      priced_runs: 0,
      left_out_runs: 2,
      price_unknown_runs: 2,
      before_cost_tracking_runs: 0,
      local_runs: 0,
    });
    const unknownReport = {
      ...REPORT,
      totals: unknownTotals,
      previous_totals: unknownTotals,
      daily: [
        day(
          "2026-12-01",
          {
            runs: 2,
            input_tokens: 400,
            output_tokens: 100,
            tokens: 500,
            left_out_runs: 2,
            price_unknown_runs: 2,
          },
          [["chat", 500]],
          0,
        ),
      ],
    };
    start({}, { report: unknownReport as typeof REPORT });
    const clean = await screen.findByRole("region", { name: "This month" });
    const unknownStat = await within(clean).findByRole("region", { name: "Estimated cost" });
    expect(unknownStat).not.toHaveTextContent("$0");
    expect(within(unknownStat).getByRole("link", { name: "price unknown" })).toBeInTheDocument();
    const chart = within(clean).getByRole("img", {
      name: "Estimated cost per day: no priced runs in this range",
    });
    expect(chart.querySelectorAll("circle")).toHaveLength(0);
    expect(chart.querySelectorAll("path")).toHaveLength(0);
    expect(within(chart).getByText("No priced runs in this range")).toBeInTheDocument();
  });

  it("lists every work kind and note writer", async () => {
    start(
      {},
      {
        report: {
          ...REPORT,
          notes_by_writer: [{ writer: "owner", notes: 2 }],
          by_kind: [
            {
              ...totals({
                runs: 2,
                input_tokens: 1800,
                output_tokens: 300,
                tokens: 2100,
              }),
              kind: "chat",
            },
          ],
        } as typeof REPORT,
      },
    );
    const writers = await screen.findByRole("list", { name: "New notes by writer" });
    for (const label of [
      "You",
      "An agent in the app",
      "An outside agent",
      "Folder import",
      "Unknown writer",
    ]) {
      expect(within(writers).getByText(label)).toBeInTheDocument();
    }
    expect(within(writers).getByText("An outside agent").closest("li")).toHaveTextContent(
      "0 notes",
    );
    const kinds = screen.getByRole("list", { name: "Usage by kind of work" });
    for (const label of ["Chat", "Automations", "Captures", "Summaries", "Other"]) {
      expect(within(kinds).getByText(label)).toBeInTheDocument();
    }
    expect(within(kinds).getByText("Other").closest("li")).toHaveTextContent("no runs");
  });

  it("downloads the usage CSV for the chosen period", async () => {
    const createObjectURL = vi.fn((_blob: Blob) => "blob:usage-csv");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    const state: { anchor?: HTMLAnchorElement } = {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      state.anchor = this;
    });
    const calls = start({
      "settings.usage.export": () => EXPORT,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.usage.export")).toContainEqual({
        action: "settings.usage.export",
        body: { period: "month" },
      }),
    );
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(state.anchor?.download).toBe(EXPORT.filename);
    expect(state.anchor?.getAttribute("href")).toBe("blob:usage-csv");
    const blob = createObjectURL.mock.calls[0]?.[0];
    if (!blob) throw new Error("missing CSV blob");
    expect(blob.type).toBe(EXPORT.content_type);
    expect(await blob.text()).toBe(EXPORT.content);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:usage-csv");
  });
});
