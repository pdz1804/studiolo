import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRecord } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { ApprovalsList } from "./approvals-list";

afterEach(() => vi.unstubAllGlobals());

const preview = (over: Partial<NonNullable<ApprovalRecord["preview"]>> = {}) => ({
  kind: "move" as const,
  summary: "move T-0001 to Doing",
  target: "T-0001 Read the outline",
  fields: [{ key: "column", label: "Column", before: "Inbox", after: "Doing" }],
  stale: false,
  can_apply: true,
  ...over,
});

const approval = (id: string, ref: string, over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  id,
  action: "board.tasks.move",
  action_version: 1,
  surface: "agent",
  actor: "agent:planner",
  tainted: false,
  status: "pending",
  input: { id: `task-${id}`, column: "doing" },
  created_at: "2026-12-22T08:00:00Z",
  summary: `move ${ref} to Doing`,
  ...over,
});

const stale = approval("ap-stale", "T-0002", {
  preview: preview({
    stale: true,
    stale_reason: "This task changed after the agent asked.",
    can_apply: false,
  }),
});

const unfound = approval("ap-unfound", "T-0003", {
  preview: preview({
    fields: [
      {
        key: "description",
        label: "Description",
        pinpointed: false,
        diff: [
          { op: "del", text: "old text" },
          { op: "add", text: "new text" },
        ],
      },
    ],
  }),
});

async function batchResults(): Promise<HTMLElement> {
  const heading = await screen.findByText("Batch results");
  const panel = heading.closest(".ap-batch-results");
  expect(panel).not.toBeNull();
  return panel as HTMLElement;
}

function serve(approvals: ApprovalRecord[]) {
  const byId = new Map(approvals.map((item) => [item.id, item]));
  return {
    "approvals.list": () => ({
      approvals: approvals.map((item) => ({ ...item, preview: null })),
      total: approvals.length,
    }),
    "approvals.get": (body: unknown) => byId.get((body as { approval_id: string }).approval_id),
  };
}

describe("ApprovalsList", () => {
  it("keeps out-of-date cards and unfound changes out of a batch", async () => {
    const good = approval("ap-good", "T-0001", { preview: preview() });
    stubApi(serve([good, stale, unfound]));

    renderWithProviders(<ApprovalsList approvals={[good, stale, unfound]} />);
    const goodBox = await screen.findByRole("checkbox", { name: "Select move T-0001 to Doing" });
    await waitFor(() => expect(goodBox).toBeEnabled());

    const staleBox = screen.getByRole("checkbox", { name: "Select move T-0002 to Doing" });
    expect(staleBox).toBeDisabled();
    expect(staleBox).toHaveAccessibleDescription("Out of date: decide it on its own card.");
    expect(await screen.findByText("This task changed after the agent asked.")).toBeInTheDocument();

    const unfoundBox = screen.getByRole("checkbox", { name: "Select move T-0003 to Doing" });
    expect(unfoundBox).toBeDisabled();
    expect(unfoundBox).toHaveAccessibleDescription(
      "The exact change could not be found: decide it on its own card.",
    );
  });

  it("approves the selected requests one by one and reports each result", async () => {
    const first = approval("ap-1", "T-0001", { preview: preview() });
    const second = approval("ap-2", "T-0004", { preview: preview() });
    const decided = new Set<string>();
    const calls = stubApi({
      ...serve([first, second, stale]),
      "approvals.decide": (body) => {
        const { approval_id, decision } = body as { approval_id: string; decision: string };
        if (approval_id === "ap-2") {
          return problem(409, "conflict", "This task changed after you opened it.");
        }
        decided.add(approval_id);
        return {
          approval_id,
          status: decision === "approve" ? "approved" : "denied",
        };
      },
    });

    renderWithProviders(<ApprovalsList approvals={[first, second, stale]} />);
    const firstBox = await screen.findByRole("checkbox", { name: "Select move T-0001 to Doing" });
    const secondBox = screen.getByRole("checkbox", { name: "Select move T-0004 to Doing" });
    await waitFor(() => expect(firstBox).toBeEnabled());
    await waitFor(() => expect(secondBox).toBeEnabled());

    const approve = screen.getByRole("button", { name: "Approve selected (0)" });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Select all/ }));
    expect(firstBox).toBeChecked();
    expect(secondBox).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select move T-0002 to Doing" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Approve selected (2)" }));
    const status = await batchResults();
    await waitFor(() => expect(within(status).getAllByRole("listitem")).toHaveLength(2));
    const results = within(status).getAllByRole("listitem");
    expect(results[0]).toHaveTextContent("Approved move T-0001 to Doing");
    expect(results[1]).toHaveTextContent("Not approved move T-0004 to Doing");
    expect(results[1]).toHaveTextContent("This task changed after you opened it.");
    expect(decided).toEqual(new Set(["ap-1"]));
    expect(
      calls.filter((call) => call.action === "approvals.decide").map((call) => call.body),
    ).toEqual([
      { approval_id: "ap-1", decision: "approve" },
      { approval_id: "ap-2", decision: "approve" },
    ]);
  });

  it("denies the selected requests through the same action", async () => {
    const one = approval("ap-1", "T-0001", { preview: preview() });
    const calls = stubApi({
      ...serve([one]),
      "approvals.decide": (body) => {
        const { approval_id } = body as { approval_id: string };
        return { approval_id, status: "denied" };
      },
    });

    renderWithProviders(<ApprovalsList approvals={[one]} />);
    const box = await screen.findByRole("checkbox", { name: "Select move T-0001 to Doing" });
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Deny selected (1)" }));
    const status = await batchResults();
    await waitFor(() =>
      expect(within(status).getByRole("listitem")).toHaveTextContent("Denied move T-0001 to Doing"),
    );
    expect(calls.find((call) => call.action === "approvals.decide")?.body).toEqual({
      approval_id: "ap-1",
      decision: "deny",
    });
  });
});
