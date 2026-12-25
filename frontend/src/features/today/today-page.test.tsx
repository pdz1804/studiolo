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
import type { ApprovalRecord, WeekCountsOutput } from "../../api/actions";
import { problem, stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { task } from "../board/board-fixtures";
import { keys as libraryKeys } from "../library/queries";
import { todayKeys } from "./queries";
import { TodayPage } from "./today-page";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

const draftItem = (over: Record<string, unknown> = {}) => ({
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
  writer: "app_agent",
  created: "2026-12-22T08:00:00Z",
  decided_at: null,
  note_id: null,
  questions: [],
  ...over,
});

const recallItem = (note_id: string, title: string) => ({
  note_id,
  title,
  due_on: "2026-12-22",
  reps: 0,
  snippet: "",
  tainted: false,
  writer: "user",
});

const emptyAutomations = () => ({
  automations: [],
  trashed: [],
  topics: [],
  scheduler_running: true,
});

const weekCounts = (over: Partial<WeekCountsOutput> = {}): WeekCountsOutput => ({
  notes_accepted: 0,
  reviews_finished: 0,
  goals: {
    links_kept: { value: 0, target: 10 },
    captures_accepted: { value: null, total: 0, target_percent: 70 },
    tasks_linked: { value: null, total: 0, target_percent: 40 },
    notes_by_agents: { value: null, total: 0, target_percent: 20 },
    weekly_digest: { value: 0, target: 4 },
  },
  week_strip: [],
  ...over,
});

const emptyRoutes = () => ({
  "library.recall.due": () => ({ today: "2026-12-22", total: 0, items: [] }),
  "library.week.get": () => weekCounts(),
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
      path("/inbox"),
      path("/recall"),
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
    "library.week.get": () => weekCounts({ notes_accepted: 10, reviews_finished: 5 }),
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
  expect(searchOf(recall).pathname).toBe("/recall");
  expect(screen.getByText("Squares").tagName).toBe("STRONG");

  const due = await screen.findByRole("link", { name: "Renew passport" });
  expect(searchOf(due).pathname).toBe("/board");
  expect(searchOf(due).searchParams.get("task")).toBeTruthy();

  expect(screen.getByText("From the web")).toBeInTheDocument();
  expect(screen.getByText("From an outside agent")).toBeInTheDocument();

  const draft = await screen.findByRole("link", { name: "A draft" });
  expect(searchOf(draft).pathname).toBe("/inbox");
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
  const section = await screen.findByRole("region", { name: /^Notes to review/ });
  const alert = await within(section).findByRole("alert");
  expect(alert).toHaveTextContent("Recall is down");
  fireEvent.click(within(section).getByRole("button", { name: "Try again" }));
  expect(await within(section).findByRole("link", { name: "Binomials" })).toBeInTheDocument();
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
    "library.week.get": () => weekCounts(),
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

it("puts the oldest pending approval on the next-action card", async () => {
  const older = approval({
    id: "approval-old",
    summary: "edit the older note",
    created_at: "2026-12-21T08:00:00Z",
  });
  const newer = approval({
    id: "approval-new",
    summary: "edit the newer note",
    created_at: "2026-12-22T08:00:00Z",
  });
  const dueTask = task({ id: "task-1", title: "Renew passport", due: "2000-01-01" });
  stubApi({
    ...emptyRoutes(),
    "approvals.list": () => ({ total: 2, approvals: [newer, older] }),
    "approvals.get": (body) =>
      [newer, older].find((item) => item.id === (body as { approval_id: string }).approval_id),
    "board.tasks.list": () => ({ tasks: [dueTask], total: 1 }),
    "library.review.list": () => ({ items: [draftItem()], total: 1 }),
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 1,
      items: [recallItem("note-1", "Binomials")],
    }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("edit the older note")).toBeInTheDocument();
  expect(next).not.toHaveTextContent("edit the newer note");
  const link = within(next).getByRole("link", { name: "Review in Waiting for you" });
  expect(link).toHaveAttribute("href", "#today-approvals-h");
});

it("puts the earliest overdue task on the next-action card and links to its board panel", async () => {
  const later = task({ id: "task-later", title: "Later task", due: "2026-12-20" });
  const earlier = task({
    id: "task-earlier",
    title: "Earlier task",
    due: "2026-12-19",
    column: "doing",
  });
  const today = task({ id: "task-today", title: "Today task", due: "2026-12-22" });
  stubApi({
    ...emptyRoutes(),
    "board.tasks.list": () => ({ tasks: [later, today, earlier], total: 3 }),
    "library.review.list": () => ({ items: [draftItem()], total: 1 }),
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 1,
      items: [recallItem("note-1", "Binomials")],
    }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("Earlier task")).toBeInTheDocument();
  const link = within(next).getByRole("link", { name: "Open task" });
  expect(searchOf(link).pathname).toBe("/board");
  expect(searchOf(link).searchParams.get("task")).toBe("task-earlier");
});

it("does not name a non-oldest approval when the page holds only part of the list", async () => {
  stubApi({
    ...emptyRoutes(),
    "approvals.list": () => ({
      total: 101,
      approvals: [approval({ id: "approval-new", summary: "newer request" })],
    }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("101 approvals are waiting")).toBeInTheDocument();
  expect(next).not.toHaveTextContent("Oldest waiting approval");
  expect(next).not.toHaveTextContent("newer request");
  const link = within(next).getByRole("link", { name: "Review in Waiting for you" });
  expect(link).toHaveAttribute("href", "#today-approvals-h");
});

it("shows a neutral due count when the task page does not hold the earliest task", async () => {
  const later = task({ id: "task-later", title: "Later task", due: "2026-12-20" });
  stubApi({
    ...emptyRoutes(),
    "board.tasks.list": () => ({ tasks: [later], total: 201 }),
    "library.review.list": () => ({ items: [draftItem()], total: 1 }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("201 tasks are due")).toBeInTheDocument();
  expect(next).not.toHaveTextContent("Later task");
  const link = within(next).getByRole("link", { name: "Open board" });
  expect(searchOf(link).pathname).toBe("/board");
  expect(searchOf(link).searchParams.get("task")).toBeNull();
});

it("puts waiting drafts on the next-action card and links to Inbox", async () => {
  stubApi({
    ...emptyRoutes(),
    "library.review.list": () => ({ items: [draftItem()], total: 2 }),
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 1,
      items: [recallItem("note-1", "Binomials")],
    }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("2 drafts are waiting in Inbox")).toBeInTheDocument();
  expect(searchOf(within(next).getByRole("link", { name: "Open Inbox" })).pathname).toBe("/inbox");
});

it("puts notes due for recall on the next-action card and links to Recall", async () => {
  stubApi({
    ...emptyRoutes(),
    "library.recall.due": () => ({
      today: "2026-12-22",
      total: 2,
      items: [recallItem("note-1", "Binomials")],
    }),
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("2 notes are due for recall")).toBeInTheDocument();
  expect(searchOf(within(next).getByRole("link", { name: "Start recall" })).pathname).toBe(
    "/recall",
  );
});

it("shows nothing is waiting with no action link when every list is empty", async () => {
  stubApi(emptyRoutes());

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  expect(await within(next).findByText("Nothing is waiting")).toBeInTheDocument();
  expect(within(next).queryByRole("link")).not.toBeInTheDocument();
});

it("shows an error and retry on the next-action card and chooses nothing until retry works", async () => {
  let attempts = 0;
  const calls = stubApi({
    ...emptyRoutes(),
    "approvals.list": () => {
      attempts += 1;
      if (attempts === 1) return problem(500, "INTERNAL", "Approvals are down");
      return { approvals: [], total: 0 };
    },
  });

  renderToday();
  const next = await screen.findByRole("region", { name: "Next action" });
  const alert = await within(next).findByRole("alert");
  expect(alert).toHaveTextContent("Could not load what is waiting.");
  expect(within(next).queryByRole("link")).not.toBeInTheDocument();
  fireEvent.click(within(next).getByRole("button", { name: "Try again" }));
  expect(await within(next).findByText("Nothing is waiting")).toBeInTheDocument();
  expect(calls.filter((call) => call.action === "approvals.list")).toHaveLength(2);
});

it("shows goals and the week strip only from library.week.get, leaving out what cannot exist", async () => {
  // Tuesday noon, so Monday is past and Sunday is still to come in every time zone.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 12) });
  stubApi({
    ...emptyRoutes(),
    "library.week.get": () =>
      weekCounts({
        notes_accepted: 4,
        reviews_finished: 2,
        goals: {
          links_kept: { value: 12, target: 10 },
          captures_accepted: { value: 8, total: 12, target_percent: 70 },
          tasks_linked: { value: null, total: 0, target_percent: 40 },
          notes_by_agents: { value: 3, total: 20, target_percent: 20 },
          weekly_digest: { value: 3, target: 4 },
        },
        week_strip: [
          {
            date: "2026-12-21",
            links_kept: 0,
            recalls: 2,
            tasks_done: 0,
            drafts_waiting: null,
            overdue_tasks: null,
            digest_slot: null,
          },
          {
            date: "2026-12-27",
            links_kept: null,
            recalls: null,
            tasks_done: null,
            drafts_waiting: null,
            overdue_tasks: null,
            digest_slot: "2026-12-27T20:00:00+07:00",
          },
        ],
      }),
  });

  renderToday();
  const week = await screen.findByRole("region", { name: "This week" });
  const goals = await within(week).findByRole("list", { name: "Weekly goals" });
  expect(goals).toHaveTextContent("Links kept");
  expect(goals).toHaveTextContent("12 / 10");
  expect(goals).toHaveTextContent("Captures accepted");
  expect(goals).toHaveTextContent("66% / 70%");
  expect(goals).toHaveTextContent("8 of 12");
  expect(goals).toHaveTextContent("Tasks linked to a note");
  expect(goals).toHaveTextContent("unknown");
  expect(goals).toHaveTextContent("Notes written by agents");
  expect(goals).toHaveTextContent("15% / 20%");
  expect(goals).toHaveTextContent("Weekly digest");
  expect(goals).toHaveTextContent("3 / 4");
  expect(week).toHaveTextContent("Notes accepted");
  expect(week).toHaveTextContent("Reviews finished");

  const strip = within(week).getByRole("list", { name: "Week strip" });
  const monday = within(strip).getByText("Mon 21").closest("li") as HTMLElement;
  expect(monday).toHaveTextContent("Links kept: 0");
  expect(monday).not.toHaveTextContent("Digest");
  expect(monday).not.toHaveTextContent("unknown");
  const sunday = within(strip).getByText("Sun 27").closest("li") as HTMLElement;
  expect(sunday).not.toHaveTextContent("Links kept");
  expect(sunday).not.toHaveTextContent("unknown");
  expect(sunday).toHaveTextContent("Digest: 20:00");
});

it("keeps query keys under the prefixes live refresh invalidates", () => {
  expect(todayKeys.dueReviews[0]).toBe("recall");
  expect(todayKeys.week[0]).toBe("recall");
  expect(todayKeys.tasksDue("2026-12-22")[0]).toBe("board");
  expect(todayKeys.approvals[0]).toBe("approvals");
  expect(libraryKeys.review[0]).toBe("review");
});
