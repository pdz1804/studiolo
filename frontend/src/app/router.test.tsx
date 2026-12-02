import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "./nav-items";
import { router } from "./router";

afterEach(() => vi.unstubAllGlobals());

it("renders every nav item and redirects / to Library", async () => {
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
  router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "All notes" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Main" });
  const more = screen.getByRole("navigation", { name: "More" });
  for (const item of NAV_ITEMS) {
    expect(item.group === "main" ? nav : more).toHaveTextContent(item.label);
  }
});
