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
          author: "agent:distiller",
          tainted: true,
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

it("keeps query keys under the prefixes live refresh invalidates", () => {
  expect(todayKeys.dueReviews[0]).toBe("recall");
  expect(todayKeys.week[0]).toBe("recall");
  expect(todayKeys.tasksDue("2026-12-22")[0]).toBe("board");
  expect(todayKeys.approvals[0]).toBe("approvals");
  expect(libraryKeys.review[0]).toBe("review");
});
