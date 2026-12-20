import { fireEvent, screen, within } from "@testing-library/react";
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

describe("AgentsPage", () => {
  it("shows the saved score, the missed questions and every tool", async () => {
    stubApi({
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
    });
    renderWithProviders(<AgentsPage />);

    expect(await screen.findByRole("heading", { name: "Agents & tools" })).toBeInTheDocument();
    const card = await screen.findByRole("region", { name: "Tool check score" });
    expect(
      within(card).getByText("Finds the right tool for 73 of 75 test questions"),
    ).toBeInTheDocument();
    expect(within(card).getByText(/Checked when v0\.5\.0 was built/)).toBeInTheDocument();

    const missed = screen.getByRole("list", { name: "Missed questions" });
    expect(within(missed).getByText("plan three steps to learn Raft")).toBeInTheDocument();
    expect(within(missed).getByText("board.tasks.create")).toBeInTheDocument();

    const tools = screen.getByRole("list", { name: "Tools" });
    expect(within(tools).getAllByRole("listitem")).toHaveLength(6);
    expect(within(tools).queryByText("library.tags.list")).not.toBeInTheDocument();
    expect(within(tools).getByText("4/5")).toBeInTheDocument();
    expect(within(tools).getAllByText("Asks you first")).toHaveLength(2);
    expect(within(tools).getByText("Skill")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(8);
    expect(within(tools).getByText("library.tags.list")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(within(tools).getAllByRole("listitem")).toHaveLength(6);
  });

  it("says when there is no saved score yet", async () => {
    const unscored = TOOLS.slice(0, 2).map((tool) => ({ ...tool, score: null }));
    stubApi({ "settings.agents.get": () => ({ score: null, tools: unscored }) });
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
});
