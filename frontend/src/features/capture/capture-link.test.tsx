import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "../../app/router";
import { stubApi } from "../../test/api-stub";
import { captureLinkUrl, validateCaptureSearch } from "./capture-link";

class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {}
  addEventListener() {}
  close() {
    this.closed = true;
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openAt(path: string) {
  vi.stubGlobal("EventSource", FakeEventSource);
  const calls = stubApi({
    "settings.appearance.get": () => ({}),
    "library.review.list": () => ({ items: [], total: 0 }),
    "capture.list": () => ({ captures: [], total: 0 }),
    "capture.submit": () => ({ snapshot_id: "s1", status: "queued" }),
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return calls;
}

describe("capture link page", () => {
  it("fills the capture field from the link and waits for Capture", async () => {
    const calls = openAt("/capture?url=https%3A%2F%2Fexample.org%2Fpage%3Fa%3D1");
    const field = await screen.findByLabelText("Link to capture");
    await waitFor(() => expect(field).toHaveValue("https://example.org/page?a=1"));
    expect(screen.getByTestId("capture-link-hint")).toHaveTextContent(
      "Nothing is saved until you press Capture.",
    );
    expect(calls.some((c) => c.action === "capture.submit")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "capture.submit")?.body).toEqual({
        url: "https://example.org/page?a=1",
      }),
    );
  });

  it("drops an address that is not a web page", async () => {
    const calls = openAt("/capture?url=javascript%3Aalert(1)");
    const field = await screen.findByLabelText("Link to capture");
    expect(field).toHaveValue("");
    expect(calls.some((c) => c.action === "capture.submit")).toBe(false);
  });

  it("accepts only http and https addresses up to the limit", () => {
    expect(captureLinkUrl("https://example.org/a")).toBe("https://example.org/a");
    expect(captureLinkUrl("http://example.org/a")).toBe("http://example.org/a");
    expect(captureLinkUrl("javascript:alert(1)")).toBeNull();
    expect(captureLinkUrl("file:///C:/a.txt")).toBeNull();
    expect(captureLinkUrl(`https://example.org/${"a".repeat(2000)}`)).toBeNull();
    expect(validateCaptureSearch({ url: "not a url" })).toEqual({ url: undefined });
  });
});
