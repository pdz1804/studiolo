import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "./nav-items";
import { routeTree } from "./router";

afterEach(() => vi.unstubAllGlobals());

function stubApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(() =>
      Promise.resolve(
        Response.json({
          notes: [],
          total: 0,
          collections: [],
          unfiled_count: 0,
          tags: [],
          items: [],
        }),
      ),
    ),
  );
}

function renderRouter(entry: string) {
  const history = createMemoryHistory({ initialEntries: [entry] });
  const router = createRouter({ routeTree, history });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { history, router };
}

it("renders every nav item and redirects / to Library", async () => {
  stubApi();
  renderRouter("/");
  expect(await screen.findByRole("heading", { name: "All notes" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Main" });
  const more = screen.getByRole("navigation", { name: "More" });
  for (const item of NAV_ITEMS) {
    expect(item.group === "main" ? nav : more).toHaveTextContent(item.label);
  }
});

it("shows the Inbox count on the sidebar item, not the topbar", async () => {
  stubApi();
  renderRouter("/library");
  await screen.findByRole("heading", { name: "All notes" });
  const nav = screen.getByRole("navigation", { name: "Main" });
  const inbox = within(nav).getByRole("link", { name: /^Inbox/ });
  await waitFor(() => expect(inbox).toHaveTextContent("0"));
  expect(screen.getByRole("banner")).not.toHaveTextContent("To review");
});

it("lands the old review address in Inbox with the selected draft", async () => {
  stubApi();
  const { router } = renderRouter("/library?c=review&note=draft-7");
  expect(await screen.findByRole("heading", { name: "To review" })).toBeInTheDocument();
  await waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({ note: "draft-7" });
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");
});

it("renders the Recall page and keeps back and forward across routes", async () => {
  stubApi();
  const { history } = renderRouter("/library");
  await screen.findByRole("heading", { name: "All notes" });

  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("link", { name: "Recall" }));
  expect(await screen.findByRole("heading", { name: "Recall" })).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: "Recall" })).toHaveAttribute("aria-current", "page");

  await act(async () => history.back());
  expect(await screen.findByRole("heading", { name: "All notes" })).toBeInTheDocument();
  await act(async () => history.forward());
  expect(await screen.findByRole("heading", { name: "Recall" })).toBeInTheDocument();
});
