import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { CaptureProvider } from "../capture/capture-context";
import { safeHref, useToReviewCount } from "./failed-captures-data";
import { ReviewInbox } from "./review-inbox";

afterEach(() => vi.unstubAllGlobals());

const draft = {
  id: "d-1",
  status: "pending",
  title: "A drafted note",
  body: "Body",
  tags: [],
  source_url: "https://example.org/a",
  snapshot_id: null,
  run_id: null,
  author: "agent:x",
  tainted: true,
  created: "2026-12-02T08:00:00Z",
  decided_at: null,
  note_id: null,
};

const failedCapture = (over: Record<string, unknown> = {}) => ({
  snapshot_id: "s-1",
  url: "https://down.example.org/page",
  final_url: null,
  title: null,
  status: "failed",
  error: "The site refused the connection.",
  failed_step: "fetch",
  failure_code: "connection_refused",
  attempts: 2,
  failed_at: "2026-12-02T09:00:00Z",
  dismissed: false,
  untrusted: true,
  run_id: null,
  draft_ids: [],
  created: "2026-12-02T08:59:00Z",
  fetched_at: null,
  ...over,
});

function renderInbox() {
  return renderWithProviders(
    <CaptureProvider>
      <ReviewInbox selected={undefined} onSelect={() => undefined} onOpenNote={() => undefined} />
    </CaptureProvider>,
  );
}

describe("To review grouping", () => {
  it("shows drafts and failed captures as two counted groups", async () => {
    stubApi({
      "library.review.list": () => ({ items: [draft] }),
      "capture.list": () => ({
        captures: [
          failedCapture(),
          failedCapture({
            snapshot_id: "s-2",
            url: "https://other.example.org/",
            failed_step: "waiting_for_model",
            error: "No drafting model is set up. Add one in Settings, then retry.",
          }),
        ],
      }),
    });
    renderInbox();
    const drafts = await screen.findByRole("region", { name: /Drafts to check/ });
    expect(within(drafts).getByText("A drafted note")).toBeInTheDocument();
    const failed = screen.getByRole("region", { name: /Captures that didn't work/ });
    expect(within(failed).getByRole("heading", { level: 2 })).toHaveTextContent("2");
    const rows = within(failed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Could not fetch")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText("2 attempts")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText(/refused the connection/)).toBeInTheDocument();
    // Only the "waiting for a drafting model" row points at Settings.
    expect(within(rows[0] as HTMLElement).queryByRole("link", { name: /Settings/ })).toBeNull();
    expect(within(rows[1] as HTMLElement).getByRole("link", { name: /Settings/ })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("shows failures even when there are no drafts, and the empty state when neither", async () => {
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({ captures: [failedCapture()] }),
    });
    renderInbox();
    expect(await screen.findByText("No drafts are waiting.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Captures that didn't work/ })).toBeInTheDocument();
  });

  it("teaches what happens when nothing needs review", async () => {
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({ captures: [] }),
    });
    renderInbox();
    expect(await screen.findByText("Nothing to review.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Captures that didn't work/ })).toBeNull();
  });

  it("shows an address as text, and as a link only for http and https", async () => {
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({
        captures: [
          failedCapture({ snapshot_id: "a", url: "javascript:alert(1)" }),
          failedCapture({ snapshot_id: "b", url: "http://good.example.org/x" }),
        ],
      }),
    });
    renderInbox();
    expect(await screen.findByText("javascript:alert(1)")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /javascript/ })).toBeNull();
    const link = screen.getByRole("link", { name: "http://good.example.org/x" });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(safeHref("file:///etc/passwd")).toBeNull();
    expect(safeHref("not a url")).toBeNull();
  });
});

describe("failed capture actions", () => {
  it("retries a capture and announces it", async () => {
    const calls = stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({ captures: [failedCapture()] }),
      "capture.retry": () => failedCapture({ status: "queued", error: null, attempts: 3 }),
      "capture.get": () => failedCapture({ status: "queued", error: null, attempts: 3 }),
    });
    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: /Retry capture of/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "capture.retry")?.body).toEqual({ snapshot_id: "s-1" }),
    );
    expect((await screen.findAllByText(/Trying again \(attempt 3\)/)).length).toBeGreaterThan(0);
  });

  it("dismisses with an Undo that brings the capture back", async () => {
    const calls = stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({ captures: [failedCapture()] }),
      "capture.dismiss": () => failedCapture({ dismissed: true }),
      "capture.undismiss": () => failedCapture(),
    });
    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: /Dismiss failed capture of/ }));
    const toast = (await screen.findAllByText("Dismissed that failed capture."))[1] as HTMLElement;
    expect(calls.some((c) => c.action === "capture.dismiss")).toBe(true);
    fireEvent.click(
      within(toast.parentElement as HTMLElement).getByRole("button", { name: "Undo" }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.action === "capture.undismiss")?.body).toEqual({
        snapshot_id: "s-1",
      }),
    );
  });

  it("lists dismissed captures on request with a way back", async () => {
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": (body) => ({
        captures:
          (body as { filter: string }).filter === "dismissed"
            ? [failedCapture({ dismissed: true })]
            : [],
      }),
    });
    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: "Show dismissed" }));
    expect(await screen.findByRole("button", { name: /Bring back failed capture/ })).toBeVisible();
  });
});

function Count() {
  const count = useToReviewCount();
  return <p data-testid="count">{count === null ? "?" : count}</p>;
}

describe("errors and focus", () => {
  it("never says nothing to review when a read failed, and the count says unknown", async () => {
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => problem(500, "internal_error", "capture list broke"),
    });
    renderWithProviders(
      <CaptureProvider>
        <Count />
        <ReviewInbox selected={undefined} onSelect={() => undefined} onOpenNote={() => undefined} />
      </CaptureProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("capture list broke");
    expect(screen.queryByText("Nothing to review.")).toBeNull();
    expect(screen.getByTestId("count")).toHaveTextContent("?");
  });

  it("moves focus to the next row after Dismiss, then to the heading when none are left", async () => {
    let rows = [failedCapture({ snapshot_id: "a" }), failedCapture({ snapshot_id: "b" })];
    stubApi({
      "library.review.list": () => ({ items: [] }),
      "capture.list": () => ({ captures: rows, total: rows.length }),
      "capture.dismiss": (body) => {
        const id = (body as { snapshot_id: string }).snapshot_id;
        rows = rows.filter((r) => r.snapshot_id !== id);
        return failedCapture({ snapshot_id: id, dismissed: true });
      },
    });
    renderInbox();
    const first = (await screen.findAllByRole("button", { name: /Dismiss failed capture/ }))[0];
    fireEvent.click(first as HTMLElement);
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Retry capture/ })).toHaveLength(1),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Retry capture/ })).toHaveFocus(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Dismiss failed capture/ }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /Captures that didn't work/ })).toHaveFocus(),
    );
  });
});
