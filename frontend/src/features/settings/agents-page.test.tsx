import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AgentsPage } from "./agents-page";

afterEach(() => vi.unstubAllGlobals());

const TOOLS = [
  {
    id: "board.tasks.create",
    description: "Adds a task to your Board",
    permission: "write",
    score: { passed: 4, asked: 5 },
  },
  {
    id: "library.draft",
    description: "Writes a draft note for you to check",
    permission: "write",
    score: { passed: 5, asked: 5 },
  },
  {
    id: "library.notes.get",
    description: "Opens one note in full",
    permission: "read",
    score: { passed: 5, asked: 5 },
  },
  {
    id: "library.recall.due",
    description: "Lists the notes to revise today",
    permission: "read",
    score: { passed: 5, asked: 5 },
  },
  {
    id: "search.query",
    description: "Finds what your notes say about a subject",
    permission: "read",
    score: { passed: 5, asked: 5 },
  },
  {
    id: "skill:weekly-digest",
    description: "Summarises the week",
    permission: null,
    score: null,
  },
  {
    id: "library.tags.list",
    description: "Lists every tag in use",
    permission: "read",
    score: { passed: 5, asked: 5 },
  },
  {
    id: "board.tasks.list",
    description: "Shows your tasks, with due dates",
    permission: "read",
    score: { passed: 5, asked: 5 },
  },
];

function start(routes: Record<string, (body: unknown) => unknown> = {}) {
  const calls = stubApi({
    "settings.agents.get": () => ({
      score: {
        score: 0.973,
        questions: 75,
        passed: 73,
        checked_at: "2026-12-20T00:00:00.000Z",
        version: "0.5.0",
        missed: [
          {
            question: "plan three steps to learn Raft",
            want: "board.tasks.create",
          },
        ],
        tools: {
          "board.tasks.create": { passed: 4, asked: 5 },
          "search.query": { passed: 5, asked: 5 },
        },
      },
      tools: TOOLS,
    }),
    ...routes,
  });
  renderWithProviders(<AgentsPage />);
  return calls;
}

describe("AgentsPage", () => {
  it("shows the saved score, the missed questions and every tool", async () => {
    start();

    expect(await screen.findByRole("heading", { name: "Agents & tools" })).toBeInTheDocument();
    const card = await screen.findByRole("region", { name: "Tool check score" });
    expect(
      within(card).getByText("Finds the right tool for 73 of 75 test questions"),
    ).toBeInTheDocument();
    expect(within(card).getByText("97.3%")).toBeInTheDocument();
    expect(within(card).getByText(/Checked when v0\.5\.0 was built/)).toBeInTheDocument();
    expect(within(card).getByText(/Needs 95% to ship/)).toBeInTheDocument();

    expect(screen.queryByRole("heading", { name: "Missed questions" })).not.toBeInTheDocument();
    const showMissed = screen.getByRole("button", { name: "Show them" });
    expect(showMissed).toHaveAttribute("aria-controls", "agents-missed");
    fireEvent.click(showMissed);
    expect(screen.getByRole("heading", { name: "Missed questions" })).toBeInTheDocument();
    expect(document.getElementById("agents-missed")).toHaveTextContent("Missed questions");
    const missed = screen.getByRole("list", { name: "Missed questions" });
    expect(within(missed).getByText("plan three steps to learn Raft")).toBeInTheDocument();
    expect(within(missed).getByText("board.tasks.create")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide them" }));
    expect(screen.queryByRole("heading", { name: "Missed questions" })).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Tools" })).toBeInTheDocument();
    const tools = screen.getByRole("list", { name: "Tools" });
    expect(within(tools).getAllByRole("listitem")).toHaveLength(6);
    expect(within(tools).queryByText("skill:weekly-digest")).not.toBeInTheDocument();
    expect(within(tools).getByText("4/5")).toBeInTheDocument();
    expect(within(tools).getAllByText("Asks you first")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(8);
    expect(within(tools).getByText("skill:weekly-digest")).toBeInTheDocument();
    expect(within(tools).getByText("Skill")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(6);
  });

  it("says when there is no saved score yet", async () => {
    const unscored = TOOLS.slice(0, 2).map((tool) => ({ ...tool, score: null }));
    stubApi({
      "settings.agents.get": () => ({ score: null, tools: unscored }),
    });
    renderWithProviders(<AgentsPage />);

    const card = await screen.findByRole("region", { name: "Tool check score" });
    expect(within(card).getByText("No tool check score saved yet")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Missed questions" })).not.toBeInTheDocument();
    const tools = screen.getByRole("list", { name: "Tools" });
    expect(within(tools).getByText("board.tasks.create")).toBeInTheDocument();
    expect(within(tools).getAllByText("—")).toHaveLength(2);
    expect(within(tools).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
  });

  it("searches, filters and sorts tools from the server data", async () => {
    stubApi({
      "settings.agents.get": () => ({
        score: {
          score: 0.973,
          questions: 75,
          passed: 73,
          checked_at: "2026-12-20T00:00:00.000Z",
          version: "0.5.0",
          missed: [],
          tools: {},
        },
        tools: TOOLS,
      }),
    });
    renderWithProviders(<AgentsPage />);
    const tools = await screen.findByRole("list", { name: "Tools" });
    expect(screen.getByRole("region", { name: "Tools summary" })).toHaveTextContent("8");
    expect(screen.getByRole("region", { name: "Tools summary" })).toHaveTextContent(
      "5 read, 2 ask you first, 1 skill.",
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), {
      target: { value: "draft" },
    });
    expect(within(tools).getAllByRole("listitem")).toHaveLength(1);
    expect(within(tools).getByText("library.draft")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), {
      target: { value: "no-such-tool" },
    });
    expect(within(tools).queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("No tools match your search.")).toBeVisible();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reads" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(5);
    expect(within(tools).getByText("library.notes.get")).toBeInTheDocument();
    expect(within(tools).queryByText("board.tasks.create")).toBeNull();
    expect(within(tools).queryByText("skill:weekly-digest")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Asks you first" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(2);
    const asks = within(tools).getAllByRole("listitem");
    expect(within(asks[0] as HTMLElement).getByText("board.tasks.create")).toBeInTheDocument();
    expect(within(asks[1] as HTMLElement).getByText("library.draft")).toBeInTheDocument();
    expect(within(tools).queryByText("library.notes.get")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Sort tools" }), {
      target: { value: "name" },
    });
    await waitFor(() => {
      const rows = within(tools).getAllByRole("listitem");
      expect(within(rows[0] as HTMLElement).getByText("board.tasks.create")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole("combobox", { name: "Sort tools" }), {
      target: { value: "highest" },
    });
    const highest = within(tools).getAllByRole("listitem");
    expect(within(highest[0] as HTMLElement).getByText("board.tasks.list")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all 8" })).toBeInTheDocument();
  });

  it("sorts by lowest score by default", async () => {
    stubApi({
      "settings.agents.get": () => ({
        score: null,
        tools: [
          {
            id: "alpha.tool",
            description: "Perfect score",
            permission: "read",
            score: { passed: 5, asked: 5 },
          },
          {
            id: "zeta.tool",
            description: "Lower score",
            permission: "read",
            score: { passed: 4, asked: 5 },
          },
        ],
      }),
    });
    renderWithProviders(<AgentsPage />);
    const tools = await screen.findByRole("list", { name: "Tools" });
    const rows = within(tools).getAllByRole("listitem");
    expect(within(rows[0] as HTMLElement).getByText("zeta.tool")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("alpha.tool")).toBeInTheDocument();
  });

  it("uses singular wording for one tool that asks first", async () => {
    stubApi({
      "settings.agents.get": () => ({
        score: null,
        tools: [
          {
            id: "board.tasks.create",
            description: "Adds a task to your Board",
            permission: "write",
            score: null,
          },
        ],
      }),
    });
    renderWithProviders(<AgentsPage />);
    const summary = await screen.findByRole("region", { name: "Tools summary" });
    expect(summary).toHaveTextContent("1 asks you first.");
  });
});
