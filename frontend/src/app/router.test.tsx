import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { failedKey } from "../features/inbox/failed-captures-data";
import { keys as libraryKeys } from "../features/library/queries";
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client, history, router };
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
  const { client } = renderRouter("/library");
  await screen.findByRole("heading", { name: "All notes" });
  const nav = screen.getByRole("navigation", { name: "Main" });
  const inbox = within(nav).getByRole("link", { name: /^Inbox/ });
  // Nothing is waiting: after both reads answer there is no badge, rather than a red 0.
  await waitFor(() => {
    expect(client.getQueryState(libraryKeys.review)?.status).toBe("success");
    expect(client.getQueryState(failedKey("failed"))?.status).toBe("success");
  });
  expect(inbox.querySelector(".count")).toBeNull();
  expect(inbox).toHaveTextContent(/^Inbox$/);
  expect(screen.getByRole("banner").querySelector(".count")).toBeNull();
});

it.each([
  ["the number waiting", 200, "3"],
  ["a question mark when the first read fails", 500, "?"],
])("shows %s on the Inbox item", async (_, status, badge) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((input: Request) =>
      Promise.resolve(
        input.url.endsWith("capture.list")
          ? Response.json({ captures: [], total: 1 }, { status })
          : Response.json({
              notes: [],
              total: 0,
              collections: [],
              unfiled_count: 0,
              tags: [],
              items: input.url.endsWith("library.review.list") ? [{ id: "a" }, { id: "b" }] : [],
            }),
      ),
    ),
  );
  renderRouter("/library");
  const nav = await screen.findByRole("navigation", { name: "Main" });
  const inbox = within(nav).getByRole("link", { name: /^Inbox/ });
  await waitFor(() => expect(inbox.querySelector(".count")).toHaveTextContent(badge));
  expect(screen.getByRole("banner").querySelector(".count")).toBeNull();
});

it("lands the old review address in Inbox with the selected draft", async () => {
  stubApi();
  const { router } = renderRouter("/library?c=review&note=draft-7");
  expect(await screen.findByRole("heading", { name: "Inbox" })).toBeInTheDocument();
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

it("offers Help beside Settings as a new-window link to the guides", async () => {
  stubApi();
  renderRouter("/library");
  const more = await screen.findByRole("navigation", { name: "More" });
  const help = within(more).getByRole("link", { name: "Help" });
  expect(help).toHaveAttribute("href", "https://pdz1804.github.io/studiolo/");
  expect(help).toHaveAttribute("target", "_blank");
  expect(help).toHaveAttribute("rel", "noopener noreferrer");
});
