import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TaskProposal } from "../../api/actions";
import { stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { task } from "./board-fixtures";
import { BoardPage } from "./board-page";
import { validateBoardSearch } from "./board-search";

afterEach(() => vi.unstubAllGlobals());

function renderBoard(client: QueryClient) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const board = createRoute({
    getParentRoute: () => root,
    path: "/board",
    validateSearch: validateBoardSearch,
    component: BoardPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([board]),
    history: createMemoryHistory({ initialEntries: ["/board"] }),
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

it("holds the proposal strip still while a card is dragged", async () => {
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
  let proposals: TaskProposal[] = [];
  stubApi({
    "board.tasks.list": () => ({ tasks: [card], total: 1 }),
    "board.proposals.list": () => ({ proposals }),
    "approvals.get": () => ({
      id: proposal.approval_id,
      status: "pending",
      tainted: false,
      preview: {
        kind: "update",
        summary: proposal.summary,
        can_apply: true,
        stale: false,
        fields: [],
      },
    }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderBoard(client);
  const open = await screen.findByRole("button", { name: /Open T-\d+ Pin the model/ });
  const item = open.closest("li");
  if (!item) throw new Error("the card is missing");
  fireEvent.mouseDown(item, { button: 0, clientX: 100, clientY: 100 });
  fireEvent.mouseMove(document, { clientX: 120, clientY: 120 });
  await waitFor(() => expect(item).toHaveClass("dragging"));

  // A new request arrives while the card is held: the strip stays as it was, so the column
  // under the pointer does not move.
  proposals = [proposal];
  await act(async () => {
    client.setQueryData(["board", "proposals"], { proposals });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.queryByRole("region", { name: "Agent proposals" })).not.toBeInTheDocument();

  fireEvent.mouseUp(document, { clientX: 120, clientY: 120 });
  expect(await screen.findByRole("region", { name: "Agent proposals" })).toHaveTextContent(
    `move ${card.ref} to Doing`,
  );
});
