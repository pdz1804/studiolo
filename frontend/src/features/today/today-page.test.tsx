import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ApprovalRecord } from "../../api/actions";
import { problem, stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { task } from "../board/board-fixtures";
import { keys as libraryKeys } from "../library/queries";
import { todayKeys } from "./queries";
import { TodayPage } from "./today-page";

afterEach(() => vi.unstubAllGlobals());

const approval = (over: Partial<ApprovalRecord>): ApprovalRecord => ({
  id: "approval-1",
  action: "library.notes.update",
  action_version: 1,
  surface: "agent",
  actor: "agent:librarian",
  tainted: false,
  status: "pending",
  input: {},
  created_at: "2026-12-22T08:00:00Z",
  summary: null,
  ...over,
});

const emptyAutomations = () => ({
  automations: [],
  trashed: [],
  topics: [],
  scheduler_running: true,
});

const emptyRoutes = () => ({
  "library.recall.due": () => ({ today: "2026-12-22", total: 0, items: [] }),
  "library.week.get": () => ({ notes_accepted: 0, reviews_finished: 0 }),
  "board.tasks.list": () => ({ tasks: [], total: 0 }),
  "library.review.list": () => ({ items: [], total: 0 }),
  "approvals.list": () => ({ approvals: [], total: 0 }),
  "automations.list": emptyAutomations,
});

function renderToday() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const path = (routePath: string, component?: () => ReactElement) =>
    createRoute({
      getParentRoute: () => root,
      path: routePath,
      component: component ?? (() => <p>Route {routePath}</p>),
    });
  const router = createRouter({
    routeTree: root.addChildren([
      path("/", TodayPage),
      path("/board"),
      path("/library"),
      path("/chat"),
      path("/settings/memory"),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const searchOf = (link: HTMLElement) => new URL(link.getAttribute("href") ?? "", "http://x");

it("shows what is due and waiting, with every waiting request on its card", async () => {
  const boardApproval = approval({
    id: "approval-board",
    action: "board.tasks.move",
    actor: "agent:planner",
    input: { id: "task-1", column: "doing" },
    summary: "move T-0001 to Doing",
  });
  const memoryApproval = approval({
    id: "approval-memory",
    action: "memory.propose",
    actor: "agent:memory",
    input: { text: "Prefers examples" },
    summary: "remember a fact",
  });
  const chatApproval = approval({
    id: "approval-chat",
    action: "library.notes.update",
    input: { id: "note-1" },
    summary: "edit a note",
  });
  const all = [boardApproval, memoryApproval, chatApproval];
  const calls = stubApi({
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 1,
      items: [
        {
          note_id: "note-1",
          title: "Binomials",
          due_on: "2026-12-22",
          reps: 2,
          snippet: "**Squares** and rectangles",
          tainted: true,
          writer: "app_agent",
        },
      ],
    }),
    "library.week.get": () => ({ notes_accepted: 10, reviews_finished: 5 }),
    "board.tasks.list": () => ({
      tasks: [task({ title: "Renew passport", due: "2000-01-01", column: "todo" })],
      total: 1,
    }),
    "library.review.list": () => ({
      total: 1,
      items: [
        {
          id: "draft-1",
          status: "pending",
          title: "A draft",
          body: "Body",
          tags: [],
          source_url: "https://example.com/read",
          snapshot_id: null,
          run_id: null,
          author: "mcp",
          tainted: true,
          writer: "outside_agent",
          created: "2026-12-22T08:00:00Z",
        },
      ],
    }),
    "approvals.list": () => ({ total: 3, approvals: all }),
    "approvals.get": (body) =>
      all.find((item) => item.id === (body as { approval_id: string }).approval_id),
    "automations.list": emptyAutomations,
  });

  renderToday();
  expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();

  const week = await screen.findByRole("region", { name: "This week" });
  expect(week).toHaveTextContent("Notes accepted");
  expect(week).toHaveTextContent("10");
  expect(week).toHaveTextContent("Reviews finished");
  expect(week).toHaveTextContent("5");

  const recall = await screen.findByRole("link", { name: "Binomials" });
  expect(searchOf(recall).pathname).toBe("/library");
  expect(searchOf(recall).searchParams.get("note")).toBe("note-1");
  expect(screen.getByText("Squares").tagName).toBe("STRONG");

  const due = await screen.findByRole("link", { name: "Renew passport" });
  expect(searchOf(due).pathname).toBe("/board");
  expect(searchOf(due).searchParams.get("task")).toBeTruthy();

  expect(screen.getByText("From the web")).toBeInTheDocument();
  expect(screen.getByText("From an outside agent")).toBeInTheDocument();

  const draft = await screen.findByRole("link", { name: "A draft" });
  expect(searchOf(draft).pathname).toBe("/library");
  expect(searchOf(draft).searchParams.get("c")).toBe("review");
  expect(searchOf(draft).searchParams.get("note")).toBe("draft-1");

  const boardCard = await screen.findByRole("region", { name: "Move T-0001 to Doing?" });
  expect(boardCard).toHaveTextContent("Move T-0001 to Doing");
  expect(await screen.findByRole("region", { name: "Remember a fact?" })).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Select move T-0001 to Doing" })).toBeInTheDocument();
  expect(screen.getByText(/Asked by @librarian/)).toBeInTheDocument();
  expect(screen.getByText(/Asked by @planner/)).toBeInTheDocument();

  const chatCard = await screen.findByRole("region", { name: "Edit a note?" });
  const approve = within(chatCard).getByRole("button", { name: "Approve" });
  await waitFor(() => expect(approve).toBeEnabled());
  expect(within(chatCard).getByRole("button", { name: "Deny" })).toBeEnabled();

  expect(calls).toContainEqual({ action: "library.recall.due", body: { limit: 50 } });
  expect(calls).toContainEqual({
    action: "board.tasks.list",
    body: { due_on_or_before: expect.any(String), include_done: false, limit: 200 },
  });
  expect(calls).toContainEqual({
    action: "approvals.list",
    body: { status: "pending", limit: 100 },
  });
});

it("says when there is nothing due or waiting", async () => {
  stubApi(emptyRoutes());

  renderToday();
  expect(await screen.findByText("Nothing is waiting for your approval.")).toBeInTheDocument();
  expect(await screen.findByText("Nothing is due for review today.")).toBeInTheDocument();
  expect(await screen.findByText("No tasks are due today.")).toBeInTheDocument();
  expect(await screen.findByText("No drafts are waiting.")).toBeInTheDocument();
});

it("shows a section error with a retry that refetches", async () => {
  let attempts = 0;
  const routes = emptyRoutes();
  const calls = stubApi({
    ...routes,
    "library.recall.due": () => {
      attempts += 1;
      if (attempts === 1) return problem(500, "INTERNAL", "Recall is down");
      return {
        today: "2026-12-22",
        total: 1,
        items: [
          {
            note_id: "note-1",
            title: "Binomials",
            due_on: "2026-12-22",
            reps: 0,
            snippet: "",
            tainted: false,
          },
        ],
      };
    },
  });

  renderToday();
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Recall is down");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("link", { name: "Binomials" })).toBeInTheDocument();
  expect(calls.filter((call) => call.action === "library.recall.due")).toHaveLength(2);
});

it("counts all waiting rows and says when it shows only the first page", async () => {
  stubApi({
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 60,
      items: [
        {
          note_id: "note-1",
          title: "Binomials",
          due_on: "2026-12-22",
          reps: 0,
          snippet: "",
          tainted: false,
        },
      ],
    }),
    "library.week.get": () => ({ notes_accepted: 0, reviews_finished: 0 }),
    "board.tasks.list": () => ({
      tasks: [task({ title: "Renew passport", due: "2026-12-20", column: "todo" })],
      total: 60,
    }),
    "library.review.list": () => ({
      total: 60,
      items: [
        {
          id: "draft-1",
          status: "pending",
          title: "A draft",
          body: "Body",
          tags: [],
          source_url: null,
          snapshot_id: null,
          run_id: null,
          author: "agent:distiller",
          tainted: false,
          created: "2026-12-22T08:00:00Z",
        },
      ],
    }),
    "approvals.list": () => ({
      total: 60,
      approvals: [
        approval({
          id: "approval-board",
          action: "board.tasks.move",
          input: { id: "task-1", column: "doing" },
          summary: "move T-0001 to Doing",
        }),
      ],
    }),
    "automations.list": emptyAutomations,
  });

  renderToday();
  expect(await screen.findAllByText("Showing the first 1 of 60.")).toHaveLength(4);
  expect(document.getElementById("today-approvals-h")).toHaveTextContent("60");
  expect(document.getElementById("today-recall-h")).toHaveTextContent("60");
  expect(document.getElementById("today-tasks-h")).toHaveTextContent("60");
  expect(document.getElementById("today-drafts-h")).toHaveTextContent("60");
});

const movePreview = {
  kind: "move" as const,
  summary: "move T-0001 to Doing",
  target: "T-0001 Read the outline",
  fields: [{ key: "column", label: "Column", before: "Inbox", after: "Doing" }],
  stale: false,
  can_apply: true,
};

function eligibleApproval(id: string, summary: string): ApprovalRecord {
  return approval({
    id,
    action: "board.tasks.move",
    actor: "agent:planner",
    input: { id: `task-${id}`, column: "doing" },
    summary,
    preview: movePreview,
  });
}

it("keeps per-request results when approving every request empties the waiting list", async () => {
  const first = eligibleApproval("ap-1", "move T-0001 to Doing");
  const second = eligibleApproval("ap-2", "move T-0002 to Doing");
  const waiting = [first, second];
  stubApi({
    ...emptyRoutes(),
    "approvals.list": () => ({ total: waiting.length, approvals: waiting }),
    "approvals.get": (body) =>
      waiting.find((item) => item.id === (body as { approval_id: string }).approval_id),
    "approvals.decide": (body) => {
      const { approval_id } = body as { approval_id: string };
      waiting.splice(
        waiting.findIndex((item) => item.id === approval_id),
        1,
      );
      return { approval_id, status: "approved" };
    },
  });

  renderToday();
  const selectAll = await screen.findByRole("checkbox", { name: /^Select all/ });
  await waitFor(() => expect(selectAll).toBeEnabled());
  fireEvent.click(selectAll);
  fireEvent.click(screen.getByRole("button", { name: "Approve selected (2)" }));

  const status = (await screen.findByText("Batch results")).closest(".ap-batch-results");
  expect(status).not.toBeNull();
  await waitFor(() =>
    expect(within(status as HTMLElement).getAllByRole("listitem")).toHaveLength(2),
  );
  expect(screen.getByText("Nothing is waiting for your approval.")).toBeInTheDocument();
  expect(
    within(status as HTMLElement)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    expect.stringContaining("Approved move T-0001 to Doing"),
    expect.stringContaining("Approved move T-0002 to Doing"),
  ]);
});

it("keeps failed results visible when a partial batch failure empties the waiting list", async () => {
  const first = eligibleApproval("ap-1", "move T-0001 to Doing");
  const second = eligibleApproval("ap-2", "move T-0002 to Doing");
  const waiting = [first, second];
  stubApi({
    ...emptyRoutes(),
    "approvals.list": () => ({ total: waiting.length, approvals: waiting }),
    "approvals.get": (body) =>
      waiting.find((item) => item.id === (body as { approval_id: string }).approval_id),
    "approvals.decide": (body) => {
      const { approval_id } = body as { approval_id: string };
      waiting.splice(
        waiting.findIndex((item) => item.id === approval_id),
        1,
      );
      if (approval_id === "ap-2") {
        return problem(409, "conflict", "This task changed after you opened it.");
      }
      return { approval_id, status: "approved" };
    },
  });

  renderToday();
  const selectAll = await screen.findByRole("checkbox", { name: /^Select all/ });
  await waitFor(() => expect(selectAll).toBeEnabled());
  fireEvent.click(selectAll);
  fireEvent.click(screen.getByRole("button", { name: "Approve selected (2)" }));

  const status = (await screen.findByText("Batch results")).closest(".ap-batch-results");
  expect(status).not.toBeNull();
  await waitFor(() =>
    expect(within(status as HTMLElement).getAllByRole("listitem")).toHaveLength(2),
  );
  expect(screen.getByText("Nothing is waiting for your approval.")).toBeInTheDocument();
  const items = within(status as HTMLElement).getAllByRole("listitem");
  expect(items[0]).toHaveTextContent("Approved move T-0001 to Doing");
  expect(items[1]).toHaveTextContent("Not approved move T-0002 to Doing");
  expect(items[1]).toHaveTextContent("This task changed after you opened it.");
});

it("keeps query keys under the prefixes live refresh invalidates", () => {
  expect(todayKeys.dueReviews[0]).toBe("recall");
  expect(todayKeys.week[0]).toBe("recall");
  expect(todayKeys.tasksDue("2026-12-22")[0]).toBe("board");
  expect(todayKeys.approvals[0]).toBe("approvals");
  expect(libraryKeys.review[0]).toBe("review");
});
