import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { RunTrace, stepLabel } from "./run-trace";

afterEach(() => vi.unstubAllGlobals());

const run = {
  id: "run-1",
  trigger: "chat",
  status: "succeeded",
  agent_id: "planner",
  subject: "t",
  model_profile: "fast",
  steps: 3,
  input_tokens: 10,
  output_tokens: 5,
  started_at: "2026-12-02T08:00:00Z",
  finished_at: "2026-12-02T08:00:02Z",
  error: null,
  step_log: [
    { n: 1, kind: "tool_call", name: "search_query", detail: '{"q":"rust"}', created_at: "x" },
    { n: 2, kind: "tool_result", name: "search_query", detail: "hits", created_at: "x" },
    { n: 3, kind: "approval", name: "board.tasks.create", detail: "ap-1", created_at: "x" },
  ],
};

const approval = (status: string) => ({
  id: "ap-1",
  action: "board.tasks.create",
  action_version: 1,
  surface: "agent",
  actor: "agent:planner",
  tainted: false,
  status,
  input: { title: "Review ownership" },
  created_at: "x",
});

describe("RunTrace", () => {
  it("names steps in plain words", () => {
    expect(stepLabel("tool_call", "search_query")).toBe("Called search_query");
    expect(stepLabel("approval", "board.tasks.create")).toBe(
      "Asked for your approval board.tasks.create",
    );
  });

  it("loads the steps when opened and lets the owner approve a held write", async () => {
    let status = "pending";
    const calls = stubApi({
      "runs.get": () => run,
      "approvals.list": () => ({ approvals: [approval(status)] }),
      "approvals.decide": () => {
        status = "approved";
        return { approval_id: "ap-1", status: "approved", result: {} };
      },
    });
    renderWithProviders(<RunTrace runId="run-1" />);
    expect(calls.some((c) => c.action === "runs.get")).toBe(false);
    fireEvent.click(await screen.findByText(/Show the steps behind this answer/));
    expect(await screen.findByText("Called search_query")).toBeInTheDocument();
    expect(await screen.findByText(/Review ownership/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "approvals.decide")?.body).toEqual({
        approval_id: "ap-1",
        decision: "approve",
      }),
    );
    expect(await screen.findByText("You approved this.")).toBeInTheDocument();
  });

  it("offers Deny and shows a decided ask without buttons", async () => {
    stubApi({
      "runs.get": () => run,
      "approvals.list": () => ({ approvals: [approval("denied")] }),
    });
    renderWithProviders(<RunTrace runId="run-1" />);
    fireEvent.click(await screen.findByText(/Show the steps behind this answer/));
    expect(await screen.findByText("You denied this.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});
