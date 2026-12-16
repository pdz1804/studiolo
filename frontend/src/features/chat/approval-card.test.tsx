import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRecord } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { ApprovalCard } from "./approval-card";

afterEach(() => vi.unstubAllGlobals());

const record = (over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  id: "ap-1",
  action: "board.tasks.update",
  action_version: 1,
  surface: "agent",
  actor: "agent:planner",
  tainted: false,
  status: "pending",
  input: { id: "t1", expected_version: 1, description: "new" },
  created_at: "2026-12-16T10:00:00Z",
  summary: "change T-0004: edit its description",
  preview: {
    kind: "update",
    summary: "change T-0004: edit its description",
    target: "T-0004 Read the outline",
    fields: [
      {
        key: "description",
        label: "Description",
        before: "Read chapter 1.",
        after: "Read chapters 1 to 4.",
        diff: [
          { op: "keep", text: "Read " },
          { op: "del", text: "chapter" },
          { op: "add", text: "chapters" },
          { op: "keep", text: " 1" },
          { op: "add", text: " to 4" },
          { op: "keep", text: "." },
        ],
      },
      { key: "priority", label: "Priority", before: "Should", after: "Must" },
    ],
    stale: false,
    can_apply: true,
  },
  ...over,
});

type Preview = NonNullable<ApprovalRecord["preview"]>;

/** The list carries no changes; the card reads them for the one request. */
const served = (one: ApprovalRecord = record()) => ({
  "approvals.list": () => ({ approvals: [{ ...one, preview: null }] }),
  "approvals.get": () => one,
});

const withPreview = (over: Partial<Preview>) =>
  record({ preview: { ...(record().preview as Preview), ...over } });

const unfound = () =>
  withPreview({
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
  });

/** Approve is off until what would change has arrived. */
async function approveButton() {
  const approve = await screen.findByRole("button", { name: "Approve" });
  await waitFor(() => expect(approve).toBeEnabled());
  return approve;
}

describe("ApprovalCard", () => {
  it("shows what changes, with removed and added words named and not only coloured", async () => {
    stubApi(served());
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    const card = await screen.findByRole("region", {
      name: "Change T-0004: edit its description?",
    });
    await approveButton();
    expect(card).toHaveTextContent("T-0004 Read the outline");
    expect(card.querySelector("del")).toHaveTextContent("removed: chapter");
    expect(card.querySelector("ins")).toHaveTextContent("added: chapters");
    expect(card).toHaveTextContent("now: Should");
    expect(card).toHaveTextContent("will become: Must");
    expect(screen.getByText("Needs your OK")).toBeInTheDocument();
  });

  it("approves and declines through the same two decisions as before", async () => {
    const calls = stubApi({
      ...served(),
      "approvals.decide": () => ({ approval_id: "ap-1", status: "approved" }),
    });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    fireEvent.click(await approveButton());
    await waitFor(() =>
      expect(calls.find((c) => c.action === "approvals.decide")?.body).toEqual({
        approval_id: "ap-1",
        decision: "approve",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.action === "approvals.decide").at(-1)?.body).toEqual({
        approval_id: "ap-1",
        decision: "deny",
      }),
    );
  });

  it("says a target changed since, and will not approve it blind", async () => {
    const calls = stubApi(
      served(
        withPreview({
          stale: true,
          stale_reason: "This task changed after the agent asked.",
          can_apply: false,
        }),
      ),
    );
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    expect(await screen.findByText(/This task changed after the agent asked/)).toBeVisible();
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(screen.getByText(/This task changed after the agent asked/)).toBeInTheDocument();
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(/Out of date/);
    expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
    expect(calls.some((c) => c.action === "approvals.decide")).toBe(false);
  });

  it("falls back to the plain input for a request that cannot describe itself", async () => {
    stubApi({
      "approvals.list": () => ({
        approvals: [
          record({
            action: "test.write_note",
            summary: null,
            preview: null,
            input: { title: "Agent note" },
          }),
        ],
      }),
    });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="test.write_note" />);
    expect(await screen.findByRole("region", { name: "Allow test.write_note?" })).toBeVisible();
    expect(screen.getByText(/Agent note/)).toBeInTheDocument();
  });

  it("folds to one line once it is decided", async () => {
    stubApi({
      "approvals.list": () => ({
        approvals: [
          record({ status: "approved", decided_at: "2026-12-16T10:05:00Z", decided_by: "user" }),
        ],
      }),
    });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    expect(await screen.findByText(/You approved/)).toHaveTextContent(
      "You approved “change T-0004: edit its description”",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("folds a denied request to a line that says denied, like the button", async () => {
    stubApi({
      "approvals.list": () => ({
        approvals: [record({ status: "denied", decided_at: "2026-12-16T10:05:00Z" })],
      }),
    });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    expect(await screen.findByText(/You denied/)).toHaveTextContent("You denied “change T-0004");
  });

  it("keeps the card and tells the owner when the gate refuses", async () => {
    stubApi({
      ...served(),
      "approvals.decide": () => problem(409, "conflict", "this task changed since you opened it"),
    });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    fireEvent.click(await approveButton());
    expect(await screen.findByText(/this task changed since you opened it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("keeps Approve off, and Deny on, until what would change has arrived", async () => {
    stubApi({ ...served(), "approvals.get": () => problem(500, "internal", "no") });
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    expect(await screen.findByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("warns when the exact change could not be found, and leaves the decision open", async () => {
    stubApi(served(unfound()));
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    const approve = await approveButton();
    expect(screen.getByText("The exact change could not be found.")).toBeVisible();
    expect(approve).toHaveAccessibleDescription(/Read the new text in full before you approve/);
  });

  it("warns more strongly when the unfound change came with untrusted content", async () => {
    stubApi(served({ ...unfound(), tainted: true }));
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    expect(await approveButton()).toHaveAccessibleDescription(/do not approve until you have read/);
  });

  it("shows no such warning when every change was found", async () => {
    stubApi(served());
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    const approve = await approveButton();
    expect(screen.queryByText("The exact change could not be found.")).not.toBeInTheDocument();
    expect(approve).not.toHaveAccessibleDescription();
  });

  it("writes out unseen characters in the title, the target and a request shown as input", async () => {
    stubApi(
      served({
        ...withPreview({ target: "T-0004 Read\u202E outline" }),
        summary: "add “Do\u200B it”",
      }),
    );
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="board.tasks.update" />);
    const card = await screen.findByRole("region", { name: /Add “Do.*U\+200B.* it”\?/ });
    await approveButton();
    expect(card).toHaveTextContent("⟨U+202E⟩");
    expect(card.textContent).not.toMatch(/[\u200B\u202E]/);
  });

  it("writes them out in the plain input of a request that cannot describe itself", async () => {
    const one = record({ summary: null, preview: null, input: { title: "note\u{E0041}" } });
    stubApi(served(one));
    renderWithProviders(<ApprovalCard approvalId="ap-1" action="test.write_note" />);
    const card = await screen.findByRole("region", { name: "Allow test.write_note?" });
    expect(card).toHaveTextContent("⟨U+E0041⟩");
    expect(card.textContent).not.toMatch(/\u{E0041}/u);
  });
});
