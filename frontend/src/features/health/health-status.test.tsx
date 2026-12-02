import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HealthStatus } from "./health-status";

function renderStatus() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HealthStatus />
    </QueryClientProvider>,
  );
}

function stubFetch(res: Response) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
}

describe("HealthStatus", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows ok and the version when the API answers", async () => {
    stubFetch(Response.json({ status: "ok", version: "9.9.9" }));
    renderStatus();
    expect(await screen.findByText(/API: ok/)).toBeInTheDocument();
    expect(screen.getByText("v9.9.9")).toBeInTheDocument();
  });

  it("shows unreachable when the API fails", async () => {
    stubFetch(new Response("boom", { status: 500 }));
    renderStatus();
    expect(await screen.findByText(/unreachable/)).toBeInTheDocument();
  });
});
