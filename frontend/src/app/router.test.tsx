import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "./nav-items";
import { router } from "./router";

afterEach(() => vi.unstubAllGlobals());

it("renders every nav item and redirects / to Library", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ status: "ok", version: "1" })));
  router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "Library" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Main" });
  for (const item of NAV_ITEMS) expect(nav).toHaveTextContent(item.label);
});
