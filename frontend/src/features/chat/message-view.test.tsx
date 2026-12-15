import { fireEvent, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../../api/actions";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { MessageView } from "./message-view";

const message = (role: "user" | "assistant", text: string): UIMessage => ({
  id: "m1",
  role,
  parts: [{ type: "text", text }],
});

describe("MessageView", () => {
  it("keeps the owner's own message as plain text", async () => {
    const { container } = renderWithProviders(
      <MessageView
        message={message("user", "Why is **this** a `list`?\n- one")}
        saved={undefined}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    await screen.findByText(/Why is \*\*this\*\*/);
    expect(container.querySelector("strong, code, li")).toBeNull();
  });

  it("formats an agent's answer", async () => {
    const { container } = renderWithProviders(
      <MessageView
        message={message("assistant", "Revise **Spaced repetition** today")}
        saved={undefined}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    await screen.findByText("Spaced repetition");
    expect(container.querySelector(".answer strong")).not.toBeNull();
  });

  it("shows the tool rows of an old chat from its stored run, without inventing any thinking", async () => {
    stubApi({
      "runs.get": () => ({
        id: "run-1",
        status: "succeeded",
        step_log: [
          {
            n: 1,
            kind: "tool_call",
            name: "search_query",
            detail: '{"q":"raft"}',
            created_at: "x",
          },
          {
            n: 2,
            kind: "tool_result",
            name: "search_query",
            detail: '{"hits":[1,2]}',
            created_at: "x",
          },
        ],
      }),
    });
    const saved = {
      id: "m1",
      role: "assistant",
      text: "Raft is a consensus algorithm.",
      agent_id: "studiolo",
      run_id: "run-1",
      sources: [],
    } as unknown as ChatMessage;
    renderWithProviders(
      <MessageView
        message={message("assistant", saved.text)}
        saved={saved}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    const toggle = await screen.findByRole("button", { name: /^Used 1 tool/ });
    expect(screen.queryByText(/Thought/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("Searched your notes")).toBeInTheDocument();
    expect(screen.getByText(/found 2 hits/)).toBeInTheDocument();
    expect(screen.getByText("search.query")).toBeInTheDocument();
  });

  it("shows nothing extra for an old answer that used no tools", async () => {
    stubApi({ "runs.get": () => ({ id: "run-2", status: "succeeded", step_log: [] }) });
    const saved = {
      id: "m1",
      run_id: "run-2",
      agent_id: "studiolo",
      sources: [],
    } as unknown as ChatMessage;
    const { container } = renderWithProviders(
      <MessageView
        message={message("assistant", "Plain answer")}
        saved={saved}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    await screen.findByText("Plain answer");
    expect(container.querySelector(".think")).toBeNull();
  });

  it("shows the thinking and tools carried in a message's own parts", async () => {
    const parts = [
      { type: "reasoning", text: "Checking the Board.", state: "done" },
      {
        type: "tool-board_tasks_list",
        toolCallId: "c1",
        state: "output-available",
        input: {},
        output: '{"tasks":[1]}',
      },
      { type: "text", text: "One task." },
    ] as UIMessage["parts"];
    renderWithProviders(
      <MessageView
        message={{ id: "m1", role: "assistant", parts }}
        saved={undefined}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Thought, used 1 tool/ }));
    expect(screen.getByText("Checking the Board.")).toBeInTheDocument();
    expect(screen.getByText("Looked at your Board")).toBeInTheDocument();
  });
});
