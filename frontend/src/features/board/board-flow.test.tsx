import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskDetail, TaskProposal } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { task } from "./board-fixtures";
import { Kanban } from "./kanban";
import { ProposalStrip } from "./proposal-strip";
import { TaskEditor } from "./task-editor";

afterEach(() => vi.unstubAllGlobals());

const detail = (over: Partial<TaskDetail> = {}): TaskDetail => ({
  ...task({ title: "Pin the model", column: "todo" }),
  description: "body",
  checklist: [],
  notes: [],
  comments: [],
  history: [],
  ...over,
});

describe("Kanban keyboard", () => {
  it("Alt+Right moves the focused card one column and announces it", async () => {
    const card = task({ title: "Pin the model", column: "todo" });
    const calls = stubApi({ "board.tasks.move": () => detail({ column: "doing" }) });
    const announce = vi.fn();
    renderWithProviders(
      <Kanban
        tasks={[card]}
        proposals={new Map()}
        selectedId={undefined}
        adding={null}
        onAdding={() => undefined}
        onOpen={() => undefined}
        announce={announce}
      />,
    );
    const open = await screen.findByRole("button", { name: /Open T-\d+ Pin the model, in To do/ });
    open.focus();
    fireEvent.keyDown(open, { key: "ArrowRight", altKey: true });
    await waitFor(() =>
      expect(calls.find((c) => c.action === "board.tasks.move")?.body).toEqual({
        id: card.id,
        column: "doing",
        before_id: null,
      }),
    );
    expect(announce).toHaveBeenCalledWith(`${card.ref} moved to Doing, position 1 of 1.`);
  });

  it("says why Alt+Left does nothing in the first column, and sends no request", async () => {
    const card = task({ column: "inbox" });
    const calls = stubApi({});
    const announce = vi.fn();
    renderWithProviders(
      <Kanban
        tasks={[card]}
        proposals={new Map()}
        selectedId={undefined}
        adding={null}
        onAdding={() => undefined}
        onOpen={() => undefined}
        announce={announce}
      />,
    );
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Open T-/ }), {
      key: "ArrowLeft",
      altKey: true,
    });
    expect(announce).toHaveBeenCalledWith(`${card.ref} is already in the first column, Inbox.`);
    expect(calls).toHaveLength(0);
  });

  it("Alt+Up on the first card says so instead of moving it", async () => {
    const first = task({ column: "doing" });
    const calls = stubApi({});
    const announce = vi.fn();
    renderWithProviders(
      <Kanban
        tasks={[first, task({ column: "doing" })]}
        proposals={new Map()}
        selectedId={undefined}
        adding={null}
        onAdding={() => undefined}
        onOpen={() => undefined}
        announce={announce}
      />,
    );
    const buttons = await screen.findAllByRole("button", { name: /^Open T-/ });
    fireEvent.keyDown(buttons[0] as HTMLElement, { key: "ArrowUp", altKey: true });
    expect(announce).toHaveBeenCalledWith(`${first.ref} is already first in Doing.`);
    expect(calls).toHaveLength(0);
  });

  it("flags a card the agent wants to move with the red-pen note", async () => {
    const card = task({ title: "Pin the model", column: "todo" });
    const proposal: TaskProposal = {
      approval_id: "a1",
      action: "board.tasks.move",
      actor: "agent:board-keeper",
      task_id: card.id,
      summary: `move ${card.ref} to Doing`,
      column: "doing",
      created_at: "2026-12-02T10:00:00.000Z",
    };
    renderWithProviders(
      <Kanban
        tasks={[card]}
        proposals={new Map([[card.id, proposal]])}
        selectedId={undefined}
        adding={null}
        onAdding={() => undefined}
        onOpen={() => undefined}
        announce={() => undefined}
      />,
    );
    expect(await screen.findByText(/Waiting for your approval/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /waiting for your approval/ })).toBeInTheDocument();
  });
});

describe("agent proposals", () => {
  const proposal: TaskProposal = {
    approval_id: "11111111-1111-1111-1111-111111111111",
    action: "board.tasks.move",
    actor: "agent:board-keeper",
    task_id: "22222222-2222-2222-2222-222222222222",
    summary: "move T-0117 to Doing",
    column: "doing",
    created_at: "2026-12-02T10:00:00.000Z",
  };

  /** The request as `approvals.get` returns it; the proposals list carries no changes. */
  const request = (pinpointed = true) => ({
    id: proposal.approval_id,
    status: "pending",
    tainted: false,
    preview: {
      kind: "update",
      summary: proposal.summary,
      can_apply: true,
      stale: false,
      fields: [
        { key: "description", label: "Description", pinpointed, diff: [{ op: "add", text: "x" }] },
      ],
    },
  });
  const served = { "approvals.get": () => request() };

  async function button(name: string | RegExp) {
    const found = await screen.findByRole("button", { name });
    await waitFor(() => expect(found).toBeEnabled());
    return found;
  }

  it("keeps the changes folded, and says so on the line when one could not be found", async () => {
    stubApi({ "approvals.get": () => request(false) });
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    const approve = await button(/^Approve/);
    const warning = screen.getByText("The exact change could not be found.");
    expect(warning).toBeVisible();
    expect(warning.closest("details")).toBeNull();
    expect(approve).toHaveAccessibleDescription(/Read the new text in full/);
  });

  it("says why Approve is off on the line itself when the task moved on", async () => {
    const one = request();
    const reason = "This task changed after the agent asked.";
    stubApi({
      "approvals.get": () => ({
        ...one,
        preview: { ...one.preview, stale: true, stale_reason: reason, can_apply: false },
      }),
    });
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    const note = await screen.findByText(reason, { exact: false });
    expect(note).toBeVisible();
    expect(note.closest("details")).toBeNull();
    const approve = screen.getByRole("button", { name: /^Approve/ });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(/Out of date/);
  });

  it("writes out unseen characters on the proposal line", async () => {
    stubApi(served);
    const hidden = { ...proposal, summary: "add “Pay\u202E me”" };
    renderWithProviders(<ProposalStrip proposals={[hidden]} onOpen={() => undefined} />);
    const approve = await button("Approve: add “Pay⟨U+202E⟩ me”");
    expect(approve.closest("li")).toHaveTextContent("wants to add “Pay⟨U+202E⟩");
    expect(approve.closest("li")?.textContent).not.toContain("\u202E");
  });

  it("keeps the changes folded and warns of nothing when each was found", async () => {
    stubApi(served);
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    await button(/^Approve/);
    expect(screen.getByText("What changes").closest("details")).not.toHaveAttribute("open");
    expect(screen.queryByText("The exact change could not be found.")).not.toBeInTheDocument();
  });

  it("shows what the agent wants and approves through the approval action", async () => {
    const calls = stubApi({
      ...served,
      "approvals.decide": () => ({ approval_id: proposal.approval_id, status: "approved" }),
    });
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    const strip = await screen.findByRole("region", { name: "Agent proposals" });
    expect(strip).toHaveTextContent("Agent wants to move T-0117 to Doing");
    expect(strip).toHaveTextContent("@board-keeper");
    await button("Approve: move T-0117 to Doing");
    fireEvent.click(within(strip).getByRole("button", { name: "Approve: move T-0117 to Doing" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "approvals.decide")?.body).toEqual({
        approval_id: proposal.approval_id,
        decision: "approve",
      }),
    );
    expect((await screen.findAllByText("Approved: move T-0117 to Doing")).length).toBeGreaterThan(
      0,
    );
  });

  it("rejects without running anything", async () => {
    const calls = stubApi({
      "approvals.decide": () => ({ approval_id: proposal.approval_id, status: "denied" }),
    });
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reject: move T-0117 to Doing" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "approvals.decide")?.body).toMatchObject({
        decision: "deny",
      }),
    );
    expect(calls.some((c) => c.action.startsWith("board."))).toBe(false);
  });

  it("explains a proposal whose task is gone", async () => {
    stubApi({ ...served, "approvals.decide": () => problem(404, "not_found", "task not found") });
    renderWithProviders(<ProposalStrip proposals={[proposal]} onOpen={() => undefined} />);
    fireEvent.click(await button(/^Approve/));
    expect((await screen.findAllByText(/That task is gone/)).length).toBeGreaterThan(0);
  });

  it("renders nothing when no agent is waiting", async () => {
    stubApi({});
    renderWithProviders(<ProposalStrip proposals={[]} onOpen={() => undefined} />);
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Agent proposals" })).not.toBeInTheDocument();
  });
});

describe("task editor", () => {
  const props = (over = {}) => ({
    task: detail(),
    onSaved: vi.fn(),
    onSavedAsNew: vi.fn(),
    onCancel: vi.fn(),
    onReload: vi.fn(async () => undefined),
    ...over,
  });

  it("saves with the version it was opened at", async () => {
    const calls = stubApi({ "board.tasks.update": () => detail({ version: 2 }) });
    const p = props();
    renderWithProviders(<TaskEditor {...p} />);
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-24" } });
    fireEvent.click(screen.getByRole("button", { name: "Save task" }));
    await waitFor(() => expect(p.onSaved).toHaveBeenCalled());
    expect(calls.find((c) => c.action === "board.tasks.update")?.body).toMatchObject({
      id: p.task.id,
      expected_version: 1,
      title: "Renamed",
      due: "2026-12-24",
    });
    // Untouched fields are not sent, so a move made meanwhile is not undone by this save.
    const sent = calls.find((c) => c.action === "board.tasks.update")?.body as object;
    expect(sent).not.toHaveProperty("column");
    expect(sent).not.toHaveProperty("priority");
    expect(sent).not.toHaveProperty("description");
  });

  it("clearing the date sends null so the server removes it", async () => {
    const calls = stubApi({ "board.tasks.update": () => detail() });
    renderWithProviders(<TaskEditor {...props({ task: detail({ due: "2026-12-24" }) })} />);
    fireEvent.change(await screen.findByLabelText("Due date"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save task" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "board.tasks.update")?.body).toMatchObject({
        due: null,
      }),
    );
  });

  it("on a conflict keeps the edits and offers copy, save as new and reload", async () => {
    const calls = stubApi({
      "board.tasks.update": () => problem(409, "conflict", "this task changed since you opened it"),
      "board.tasks.create": () => detail({ title: "Renamed (my version)" }),
    });
    const p = props();
    renderWithProviders(<TaskEditor {...p} />);
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save task" }));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("changed since you opened it");
    expect(screen.getByLabelText("Title")).toHaveValue("Renamed");
    fireEvent.click(within(notice).getByRole("button", { name: "Save as a new task" }));
    await waitFor(() => expect(p.onSavedAsNew).toHaveBeenCalled());
    expect(calls.find((c) => c.action === "board.tasks.create")?.body).toMatchObject({
      title: "Renamed (my version)",
    });
  });

  it("refuses an empty title without a request", async () => {
    const calls = stubApi({});
    renderWithProviders(<TaskEditor {...props()} />);
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save task" }));
    expect(screen.getByRole("alert")).toHaveTextContent("A task needs a title.");
    expect(calls).toHaveLength(0);
  });
});
