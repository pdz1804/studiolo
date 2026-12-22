import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetStatus } from "../../api/actions";
import { type Handler, renderWithProviders, stubApi } from "../../test/api-stub";
import { UsagePage } from "./usage-page";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const mutable = URL as unknown as Record<string, unknown>;
  delete mutable.createObjectURL;
  delete mutable.revokeObjectURL;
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

const REPORT = {
  period: "month",
  start: "2026-12-01T00:00:00+00:00",
  end: "2027-01-01T00:00:00+00:00",
  totals: totals(),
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

const SEARCH = {
  enabled: false,
  model_ready: false,
  downloading: false,
  error: null,
  downloaded_bytes: 0,
  total_bytes: 2_000,
};

const STORAGE = {
  vault_notes: 9,
  vault_bytes: 1_100_000,
  attachments_files: 4,
  attachment_chats: 2,
  attachments_bytes: 14_900_000,
  database_bytes: 3_900_000,
};

const BACKUP = {
  path: "C:/studiolo/backups/studiolo-manual-2026-12-21.db",
  filename: "studiolo-manual-2026-12-21.db",
  size_bytes: 3_900_000,
};

const EXPORT = {
  filename: "studiolo-usage-month-2026-12-21.csv",
  content_type: "text/csv; charset=utf-8",
  content: "time,kind,model,tokens,cost\n2026-12-21T10:00:00.000+00:00,chat,gpt-4o,2500,0.12\n",
  runs: 6,
};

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
    "settings.search.get": () => SEARCH,
    "settings.search.set": (body) => ({
      ...SEARCH,
      ...(body as object),
      downloading: (body as { enabled: boolean }).enabled,
      downloaded_bytes: 500,
    }),
    "settings.storage.get": () => STORAGE,
    "settings.storage.backup": () => BACKUP,
    ...routes,
  });
  renderWithProviders(<UsagePage />);
  return calls;
}

describe("UsagePage", () => {
  it("shows totals, splits, dearest chats, estimates and cost notes", async () => {
    start();
    expect(await screen.findByRole("heading", { name: "Usage & storage" })).toBeInTheDocument();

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

  it("turns on search by meaning and shows download progress and size", async () => {
    const calls = start();
    const toggle = await screen.findByRole("switch", { name: "Search notes by meaning" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/\(2\.0 KB\)/)).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.search.set")).toContainEqual({
        action: "settings.search.set",
        body: { enabled: true },
      }),
    );
    expect(await screen.findByText("Downloading the search model: 500 B of 2.0 KB.")).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Downloading the search model" }),
    ).toHaveAttribute("value", "500");
  });

  it("shows a failed download, stops polling and retries", async () => {
    let fail = true;
    const calls = start({
      "settings.search.set": (body) => {
        const enabled = (body as { enabled: boolean }).enabled;
        if (fail) return { ...SEARCH, enabled, downloading: false, error: "offline" };
        return { ...SEARCH, enabled, downloading: true, downloaded_bytes: 10 };
      },
    });
    const toggle = await screen.findByRole("switch", { name: "Search notes by meaning" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    expect(
      await screen.findByText("The search model could not be downloaded: offline."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();

    const gets = () => calls.filter((call) => call.action === "settings.search.get").length;
    const before = gets();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(gets()).toBe(before);

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.search.set")).toHaveLength(2),
    );
    expect(calls.filter((call) => call.action === "settings.search.set")).toContainEqual({
      action: "settings.search.set",
      body: { enabled: true },
    });
    expect(
      await screen.findByRole("progressbar", { name: "Downloading the search model" }),
    ).toBeVisible();
  });

  it("shows storage sizes and backs up the database", async () => {
    const calls = start();
    expect(await screen.findByText("9 Markdown files in your vault folder")).toBeInTheDocument();
    expect(screen.getByText("4 files in 2 chats")).toBeInTheDocument();
    expect(screen.getByText("1.0 MB")).toBeInTheDocument();
    expect(screen.getByText("14.2 MB")).toBeInTheDocument();
    expect(screen.getByText("3.7 MB")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back up" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.storage.backup")).toHaveLength(1),
    );
    expect(await screen.findByText(/Saved studiolo-manual-2026-12-21\.db/)).toBeVisible();
  });
});
