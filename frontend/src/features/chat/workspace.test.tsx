import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadDetail } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { defaultWorkspaceOpen, saveWorkspaceOpen, Workspace } from "./workspace";

const detail = (messages: Record<string, unknown>[]): ThreadDetail =>
  ({
    thread: { id: "thread-1", title: "Raft", agent_id: "studiolo", tainted: false },
    messages,
  }) as unknown as ThreadDetail;

const toolRun = {
  id: "run-1",
  status: "succeeded",
  step_log: [
    { n: 1, kind: "tool_call", name: "search_query", detail: '{"q":"raft"}', created_at: "x" },
    {
      n: 2,
      kind: "tool_result",
      name: "search_query",
      detail: '{"hits":["A short preview"]}…',
      created_at: "x",
      has_full: true,
    },
  ],
};

function StatefulWorkspace({ thread }: { thread: ThreadDetail }) {
  const [selected, setSelected] = useState<{
    runId: string;
    resultStep?: number;
    hasFull?: boolean;
  } | null>(null);
  return (
    <Workspace
      detail={thread}
      open
      onClose={vi.fn()}
      selected={selected}
      onSelectResult={setSelected}
    />
  );
}

describe("Workspace", () => {
  beforeEach(() => localStorage.clear());

  it("shows this thread's questions, activity and notes, then lazily loads and copies a full result", async () => {
    const calls = stubApi({
      "memory.list": () => ({ facts: [{ id: "memory-1", text: "Use short examples." }] }),
      "runs.get": (body) =>
        (body as { full_step?: number }).full_step
          ? {
              ...toolRun,
              step_log: [
                toolRun.step_log[0],
                { ...toolRun.step_log[1], full_detail: '{"hits":["Complete result body"]}' },
              ],
            }
          : toolRun,
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    const thread = detail([
      { id: "question-1", role: "user", text: "anything urgent", sources: [] },
      {
        id: "answer-1",
        role: "assistant",
        text: "The Raft note explains consensus.",
        run_id: "run-1",
        sources: [{ n: 1, note_id: "note-1", title: "Raft consensus" }],
      },
    ]);
    renderWithProviders(<StatefulWorkspace thread={thread} />);

    expect(await screen.findByRole("link", { name: "anything urgent" })).toHaveAttribute(
      "href",
      "#chat-message-question-1",
    );
    await screen.findByRole("button", { name: /Searched your notes/ });
    expect(screen.getByRole("link", { name: /Raft consensus/ })).toBeVisible();
    expect(calls.filter((call) => call.action === "runs.get")).toHaveLength(1);
    expect(calls.find((call) => call.action === "runs.get")?.body).toEqual({ id: "run-1" });
    expect(await screen.findByText("Use short examples.")).toBeVisible();
    expect(calls).toContainEqual({ action: "memory.list", body: { thread_id: "thread-1" } });

    fireEvent.click(screen.getByRole("button", { name: /Searched your notes/ }));
    expect(await screen.findByText(/Complete result body/)).toBeVisible();
    await waitFor(() => {
      expect(
        calls.some((call) => call.body && (call.body as { full_step?: number }).full_step === 2),
      ).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy result" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('{"hits":["Complete result body"]}');
  });

  it("shows empty states for a new thread and remembers the panel preference", async () => {
    stubApi({ "memory.list": () => ({ facts: [] }) });
    renderWithProviders(<StatefulWorkspace thread={detail([])} />);
    expect(await screen.findByText("Questions you ask will appear here.")).toBeVisible();
    expect(await screen.findByText("Tool actions from this chat will appear here.")).toBeVisible();
    expect(await screen.findByText("Notes used in answers will appear here.")).toBeVisible();
    expect(screen.queryByText("Attachments")).toBeNull();
    expect(await screen.findByText("Facts used in this chat will appear here.")).toBeVisible();

    // Nothing chosen yet: the panel opens only in a window wide enough to hold it.
    vi.stubGlobal("innerWidth", 1280);
    expect(defaultWorkspaceOpen()).toBe(false);
    vi.stubGlobal("innerWidth", 1440);
    expect(defaultWorkspaceOpen()).toBe(true);
    saveWorkspaceOpen(false);
    expect(defaultWorkspaceOpen()).toBe(false);
    saveWorkspaceOpen(true);
    expect(defaultWorkspaceOpen()).toBe(true);
  });

  it("explains when an older run has only a preview", async () => {
    const oldRun = {
      id: "run-legacy",
      status: "succeeded",
      step_log: [
        { n: 1, kind: "tool_call", name: "search_query", detail: '{"q":"old"}', created_at: "x" },
        {
          n: 2,
          kind: "tool_result",
          name: "search_query",
          detail: "Saved preview only",
          created_at: "x",
          has_full: false,
        },
      ],
    };
    const calls = stubApi({ "runs.get": () => oldRun });
    renderWithProviders(
      <StatefulWorkspace
        thread={detail([
          {
            id: "answer-legacy",
            role: "assistant",
            text: "Old answer",
            run_id: "run-legacy",
            sources: [],
          },
        ])}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Searched your notes/ }));
    expect(await screen.findByText(/A full result was not saved/)).toBeVisible();
    expect(screen.getByText("Saved preview only")).toBeVisible();
    expect(
      calls.every((call) => (call.body as { full_step?: number }).full_step === undefined),
    ).toBe(true);
  });

  it("keeps the preview visible and reports a full-result load failure", async () => {
    const calls = stubApi({
      "runs.get": (body) =>
        (body as { full_step?: number }).full_step
          ? problem(503, "unavailable", "The full result could not be loaded")
          : toolRun,
    });
    renderWithProviders(
      <StatefulWorkspace
        thread={detail([
          {
            id: "answer-full-error",
            role: "assistant",
            text: "Answer with a full result",
            run_id: "run-1",
            sources: [],
          },
        ])}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Searched your notes/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the full result");
    expect(screen.getByText(/Short preview|hits/)).toBeVisible();
    expect(screen.queryByText(/A full result was not saved/)).toBeNull();
    expect(calls.some((call) => (call.body as { full_step?: number }).full_step === 2)).toBe(true);
  });
});
