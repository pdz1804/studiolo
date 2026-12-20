import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EVENT_TOPICS, FALLBACK_POLL_MS, useLiveEvents } from "../../app/use-live-events";
import { stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { CaptureProvider, STALL_MS, useCaptures } from "./capture-context";
import { CaptureForm, CaptureStrip } from "./capture-form";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

class FakeEventSource {
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (event: Event) => void>();
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(topic: string, listener: (event: Event) => void) {
    this.listeners.set(topic, listener);
  }
  close() {
    this.closed = true;
  }
  emit(topic: string) {
    this.listeners.get(topic)?.(new Event(topic));
  }
}

function Harness({ strip = false }: { strip?: boolean }) {
  const { captures, refresh } = useCaptures();
  const live = useLiveEvents(() => refresh(true));
  return (
    <>
      <p data-testid="live">{live}</p>
      <CaptureForm />
      {strip && <CaptureStrip />}
      <ul aria-label="tracked">
        {captures.map((c) => (
          <li key={c.snapshotId}>
            {c.url} is {c.status} {c.error} {c.stalled ? "stalled" : ""}
          </li>
        ))}
      </ul>
    </>
  );
}

function setup(strip = false) {
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <CaptureProvider>
          <Harness strip={strip} />
        </CaptureProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("capture flow", () => {
  it("submits a link, toasts, then follows the live status from the event stream", async () => {
    let status: "queued" | "failed" = "queued";
    const calls = stubApi({
      "capture.submit": () => ({ snapshot_id: "s1", status: "queued" }),
      "capture.get": () => ({
        snapshot_id: "s1",
        url: "https://example.org/a",
        final_url: null,
        title: null,
        status,
        error: status === "failed" ? "address is not allowed" : null,
        untrusted: true,
        run_id: null,
        draft_ids: [],
        created: "2026-12-02T10:00:00Z",
        fetched_at: null,
      }),
    });
    setup();

    fireEvent.change(screen.getByLabelText("Link to capture"), {
      target: { value: "https://example.org/a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));

    expect(await screen.findByText(/https:\/\/example.org\/a is queued/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Capturing");
    expect(calls.find((c) => c.action === "capture.submit")?.body).toEqual({
      url: "https://example.org/a",
    });

    status = "failed";
    act(() => FakeEventSource.instances[0]?.emit("capture.failed"));
    expect(await screen.findByText(/is failed address is not allowed/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Capture failed: address is not allowed",
      ),
    );
  });

  it("reports a refused submit instead of pretending it was queued", async () => {
    stubApi({
      "capture.submit": () =>
        Response.json(
          {
            type: "x",
            title: "t",
            status: 400,
            detail: "That address is not allowed.",
            code: "capture_rejected",
          },
          { status: 400 },
        ),
    });
    setup();
    fireEvent.change(screen.getByLabelText("Link to capture"), {
      target: { value: "http://127.0.0.1/x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Could not capture: That address is not allowed.",
    );
    expect(screen.queryByText(/is queued/)).toBeNull();
  });

  it("listens to every named topic and closes the stream on unmount", () => {
    const { unmount } = setup();
    const source = FakeEventSource.instances[0];
    expect(source?.url).toBe("/api/events");
    for (const topic of EVENT_TOPICS) expect(source?.listeners.has(topic)).toBe(true);
    unmount();
    expect(source?.closed).toBe(true);
  });

  it("stops waiting after two minutes and says a drafting model is needed", async () => {
    const calls = stubApi({
      "capture.submit": () => ({ snapshot_id: "s2", status: "queued" }),
      "capture.get": () => ({
        snapshot_id: "s2",
        url: "https://example.org/b",
        final_url: null,
        title: null,
        status: "fetched",
        error: null,
        untrusted: true,
        run_id: null,
        draft_ids: [],
        created: "2026-12-02T10:00:00Z",
        fetched_at: "2026-12-02T10:00:01Z",
      }),
    });
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    setup();
    fireEvent.change(screen.getByLabelText("Link to capture"), {
      target: { value: "https://example.org/b" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByText(/is queued/);

    now.mockReturnValue(1_000_000 + STALL_MS + 1000);
    act(() => FakeEventSource.instances[0]?.emit("capture.fetched"));
    expect(await screen.findByText(/stalled/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("A drafting model must be set up"),
    );
    const before = calls.filter((c) => c.action === "capture.get").length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.filter((c) => c.action === "capture.get").length).toBe(before);
    now.mockRestore();
  });

  it("marks a capture waiting for budget without stalling, failing or asking for a model", async () => {
    const calls = stubApi({
      "capture.submit": () => ({ snapshot_id: "s4", status: "queued" }),
      "capture.get": () => ({
        snapshot_id: "s4",
        url: "https://example.org/d",
        final_url: null,
        title: null,
        status: "waiting_for_budget",
        error: null,
        untrusted: true,
        run_id: null,
        draft_ids: [],
        created: "2026-12-02T10:00:00Z",
        fetched_at: "2026-12-02T10:00:01Z",
      }),
    });
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(2_000_000);
    setup(true);
    fireEvent.change(screen.getByLabelText("Link to capture"), {
      target: { value: "https://example.org/d" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByText(/is queued/);

    now.mockReturnValue(2_000_000 + STALL_MS + 1000);
    act(() => FakeEventSource.instances[0]?.emit("capture.waiting_for_budget"));
    expect(await screen.findByText(/is waiting_for_budget/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("capture-state")).toHaveTextContent("waiting for budget"),
    );
    expect(screen.queryByText(/stalled/)).toBeNull();
    expect(screen.queryByText(/must be set up/)).toBeNull();
    expect(screen.queryByText(/Capture failed/)).toBeNull();

    const before = calls.filter((c) => c.action === "capture.get").length;
    act(() => FakeEventSource.instances[0]?.emit("capture.waiting_for_budget"));
    await waitFor(() =>
      expect(calls.filter((c) => c.action === "capture.get").length).toBeGreaterThan(before),
    );
    now.mockRestore();
  });

  it("asks for one status read at a time per capture", async () => {
    let release: (value: Response) => void = () => undefined;
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | string | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("capture.submit")) {
          return Response.json({ snapshot_id: "s3", status: "queued" });
        }
        reads += 1;
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }),
    );
    setup();
    fireEvent.change(screen.getByLabelText("Link to capture"), {
      target: { value: "https://example.org/c" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByText(/is queued/);
    act(() => {
      FakeEventSource.instances[0]?.emit("capture.queued");
      FakeEventSource.instances[0]?.emit("capture.fetched");
    });
    await waitFor(() => expect(reads).toBe(1));
    release(Response.json({ detail: "x" }, { status: 500 }));
  });
});

describe("live events", () => {
  it("reports the stream as live once it opens", () => {
    setup();
    act(() => FakeEventSource.instances[0]?.onopen?.());
    expect(screen.getByTestId("live")).toHaveTextContent("live");
  });

  it("says live updates stopped when the browser gives up, and falls back to polling", () => {
    vi.useFakeTimers();
    setup();
    const source = FakeEventSource.instances[0];
    act(() => {
      if (source) source.readyState = FakeEventSource.CLOSED;
      source?.onerror?.();
    });
    expect(screen.getByTestId("live")).toHaveTextContent("stopped");
    act(() => void vi.advanceTimersByTime(FALLBACK_POLL_MS + 10));
  });

  it("shows reconnecting for a transient drop", () => {
    setup();
    act(() => FakeEventSource.instances[0]?.onerror?.());
    expect(screen.getByTestId("live")).toHaveTextContent("reconnecting");
  });
});
