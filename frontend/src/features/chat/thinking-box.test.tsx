import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import type { Step } from "./steps";
import { ThinkingBox } from "./thinking-box";

const tool = (over: Partial<Extract<Step, { kind: "tool" }>> = {}): Step => ({
  kind: "tool",
  id: "c1",
  tool: "board_tasks_list",
  state: "done",
  input: '{"column":"all"}',
  output: '{"tasks":[{"title":"A"},{"title":"B"},{"title":"C"}]}',
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ThinkingBox while the agent works", () => {
  it("shows Thinking with a running clock before any text arrives", () => {
    const startedAt = Date.now();
    render(<ThinkingBox reasoning={null} steps={[]} live stopped={false} startedAt={startedAt} />);
    expect(screen.getByText("Thinking")).toBeInTheDocument();
    expect(screen.getByText("0 s")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByText("6 s")).toBeInTheDocument();
  });

  it("streams the provider's thinking summary inside the box, in any language", () => {
    render(
      <ThinkingBox
        reasoning={["Người dùng muốn biết việc còn lại."]}
        steps={[tool({ state: "running", output: "" })]}
        live
        stopped={false}
        startedAt={Date.now()}
      />,
    );
    expect(screen.getByText(/Người dùng muốn biết việc còn lại/)).toBeInTheDocument();
    // A call still running has no details to open yet.
    expect(screen.getByText("Looking at your Board")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /details/ })).toBeNull();
  });

  it("leaves out an empty thinking summary instead of showing a blank", () => {
    const { container } = render(
      <ThinkingBox reasoning={[""]} steps={[]} live stopped={false} startedAt={Date.now()} />,
    );
    expect(container.querySelector(".think-text")).toBeNull();
  });
});

describe("ThinkingBox once the answer has started", () => {
  function foldAfter(reasoning: string[] | null, steps: Step[], seconds: number, stopped = false) {
    const startedAt = Date.now();
    const view = render(
      <ThinkingBox
        reasoning={reasoning}
        steps={steps}
        live
        stopped={stopped}
        startedAt={startedAt}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(seconds * 1000);
    });
    view.rerender(
      <ThinkingBox
        reasoning={reasoning}
        steps={steps}
        live={false}
        stopped={stopped}
        startedAt={startedAt}
      />,
    );
    return view;
  }

  it("folds to how long it thought and how many tools it used, plural", () => {
    foldAfter(["Weighing it."], [tool(), tool({ id: "c2" })], 4);
    expect(screen.getByText("Thought for 4 seconds, used 2 tools")).toBeInTheDocument();
    expect(screen.queryByText("Looked at your Board")).toBeNull(); // folded: no rows
  });

  it("uses the singular for one second and one tool", () => {
    foldAfter(["Quick."], [tool()], 1);
    expect(screen.getByText("Thought for 1 second, used 1 tool")).toBeInTheDocument();
  });

  it("opens again to show the thinking and the tool rows, and folds back", () => {
    foldAfter(["Weighing it."], [tool()], 4);
    const toggle = screen.getByRole("button", { name: /Thought for 4 seconds/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Weighing it.")).toBeInTheDocument();
    expect(screen.getByText("Looked at your Board")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByText("Weighing it.")).toBeNull();
  });

  it("says only Used N tools when the model shared no thinking", () => {
    foldAfter(null, [tool(), tool({ id: "c2" }), tool({ id: "c3" })], 3);
    expect(screen.getByText("Used 3 tools")).toBeInTheDocument();
    expect(screen.queryByText(/Thought/)).toBeNull();
  });

  it("shows no box at all when there was no thinking and no tools", () => {
    const { container } = foldAfter(null, [], 2);
    expect(container).toBeEmptyDOMElement();
  });

  it("says it was stopped when the owner stopped it while thinking", () => {
    foldAfter([""], [tool()], 5, true);
    expect(screen.getByText("Stopped after 5 seconds, used 1 tool")).toBeInTheDocument();
  });
});

describe("a tool still running after the answer has started", () => {
  const running = tool({ state: "running", output: "" });

  it("keeps the box open with its spinner while the agent is still working", () => {
    const { container } = render(
      <ThinkingBox
        reasoning={null}
        steps={[running]}
        live={false}
        working
        stopped={false}
        startedAt={Date.now()}
      />,
    );
    expect(screen.getByText("Looking at your Board")).toBeInTheDocument();
    expect(container.querySelector(".spin")).not.toBeNull();
  });

  it("shows a call the turn ended without as not finished, with no spinner", () => {
    const { container } = render(
      <ThinkingBox
        reasoning={null}
        steps={[running]}
        live={false}
        working={false}
        stopped={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Used 1 tool/ }));
    expect(screen.getByText(/did not finish/)).toBeInTheDocument();
    expect(container.querySelector(".spin")).toBeNull();
  });
});

describe("a box with nothing inside", () => {
  it("has no toggle when a stopped turn had no thinking and no tools", () => {
    render(
      <ThinkingBox
        reasoning={null}
        steps={[]}
        live={false}
        stopped
        stoppedAt={Date.now()}
        startedAt={Date.now() - 4000}
      />,
    );
    expect(screen.getByText("Stopped after 4 seconds")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("has no toggle when the thinking summary was empty and no tool ran", () => {
    render(<ThinkingBox reasoning={[""]} steps={[]} live={false} stopped={false} />);
    expect(screen.getByText("Thought")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a tool row", () => {
  const open = () => {
    render(<ThinkingBox reasoning={null} steps={[tool()]} live={false} stopped={false} />);
    fireEvent.click(screen.getByRole("button", { name: /^Used 1 tool/ }));
  };

  it("has the plain name, the tool id and a short result", () => {
    open();
    expect(screen.getByText("Looked at your Board")).toBeInTheDocument();
    expect(screen.getByText(/found 3 tasks/)).toBeInTheDocument();
    expect(screen.getByText("board.tasks.list")).toBeInTheDocument();
  });

  it("shows the call's input and the result as the model saw it under View details", () => {
    open();
    expect(screen.queryByText("The model got back")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View details of board.tasks.list" }));
    expect(screen.getByText("Asked for")).toBeInTheDocument();
    expect(screen.getByText(/"column": "all"/)).toBeInTheDocument();
    expect(screen.getByText("The model got back")).toBeInTheDocument();
    expect(screen.getByText(/"title": "C"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide details of board.tasks.list" }));
    expect(screen.queryByText("The model got back")).toBeNull();
  });

  it("marks a failed call and says why", () => {
    render(
      <ThinkingBox
        reasoning={null}
        steps={[
          tool({
            tool: "library_notes_get",
            state: "error",
            output: '{"error":"that note is in Trash"}',
          }),
        ]}
        live={false}
        stopped={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Used 1 tool/ }));
    expect(screen.getByText("that note is in Trash")).toBeInTheDocument();
    expect(screen.getByText("library.notes.get")).toBeInTheDocument();
  });

  it("names a tool it has no words for by its own name", () => {
    render(
      <ThinkingBox
        reasoning={null}
        steps={[tool({ tool: "mystery_tool", output: "plain text result" })]}
        live={false}
        stopped={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Used 1 tool/ }));
    expect(screen.getByText("Used mystery tool")).toBeInTheDocument();
    expect(screen.getByText("mystery_tool")).toBeInTheDocument();
    expect(screen.getByText("plain text result")).toBeInTheDocument();
  });
});

describe("a held write", () => {
  it("keeps its Approve and Deny buttons inside the box", async () => {
    vi.useRealTimers();
    stubApi({
      "approvals.list": () => ({
        approvals: [
          {
            id: "ap-1",
            action: "board.tasks.create",
            action_version: 1,
            surface: "agent",
            actor: "agent:planner",
            tainted: false,
            status: "pending",
            input: { title: "Review ownership" },
            created_at: "x",
          },
        ],
      }),
    });
    renderWithProviders(
      <ThinkingBox
        reasoning={null}
        steps={[
          tool({ tool: "board_tasks_create", output: '{"status":"waiting_for_approval"}' }),
          { kind: "approval", id: "a1", approvalId: "ap-1", action: "board.tasks.create" },
        ]}
        live={false}
        stopped={false}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Used 1 tool/ }));
    expect(await screen.findByText(/Review ownership/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
  });
});
