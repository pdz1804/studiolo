import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ApprovalRecord } from "../../api/actions";
import { stubApi } from "../../test/api-stub";
import { task } from "../board/board-fixtures";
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
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const searchOf = (link: HTMLElement) => new URL(link.getAttribute("href") ?? "", "http://x");

it("shows what is due and waiting, each opening where it is decided", async () => {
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
    "approvals.list": () => ({
      approvals: [
        approval({
          id: "approval-board",
          action: "board.tasks.move",
          input: { id: "task-1", column: "doing" },
          summary: "move T-0001 to Doing",
        }),
        approval({
          id: "approval-memory",
          action: "memory.propose",
          input: { text: "Prefers examples" },
          summary: "remember a fact",
        }),
        approval({
          id: "approval-chat",
          action: "library.notes.update",
          input: { id: "note-1" },
          summary: "edit a note",
        }),
      ],
    }),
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

  const board = await screen.findByRole("link", { name: "Open on Board" });
  expect(searchOf(board).pathname).toBe("/board");
  expect(searchOf(board).searchParams.get("task")).toBe("task-1");
  expect(searchOf(screen.getByRole("link", { name: "Open Memory" })).pathname).toBe(
    "/settings/memory",
  );
  expect(searchOf(screen.getByRole("link", { name: "Open Chat" })).pathname).toBe("/chat");
  expect(screen.getByText("move T-0001 to Doing")).toBeInTheDocument();

  expect(calls).toContainEqual({ action: "library.recall.due", body: { limit: 50 } });
  expect(calls).toContainEqual({
    action: "approvals.list",
    body: { status: "pending", limit: 100 },
  });
});
