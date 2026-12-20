import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { ContextRing } from "./context-ring";
import { MessageView } from "./message-view";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

const USAGE = {
  context_tokens: 400,
  context_window: 1000,
  compact_at: 1000,
  provider: "openai",
  model: "gpt-4o",
  cost_usd: 0.0123,
  priced_runs: 2,
  unpriced_runs: 0,
  cost_note: null,
  summary: "Older turns were about Rust ownership.",
  summary_messages: 4,
};

function renderRing(usage: Record<string, unknown> = USAGE) {
  const calls = stubApi({ "chat.threads.usage": () => usage });
  renderWithProviders(<ContextRing threadId="t1" />);
  return calls;
}

async function ringWithFill() {
  const ring = await screen.findByRole("button", { name: "Context usage" });
  await waitFor(() => expect(ring).toHaveAttribute("data-fill", "40"));
  return ring;
}

describe("ContextRing", () => {
  it("fills toward the compaction point and keeps every number off screen until asked", async () => {
    const calls = renderRing();
    const ring = await ringWithFill();
    expect(ring).toHaveTextContent("");
    expect(ring.querySelector(".ring-fill")).toHaveAttribute("stroke-dashoffset", "60");
    expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull();
    expect(calls.find((c) => c.action === "chat.threads.usage")?.body).toEqual({ id: "t1" });

    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Context: 400 of 1,000 tokens");
    expect(card).toHaveTextContent("Compacts at 1,000 tokens");
    expect(card).toHaveTextContent("Cost: $0.0123 estimate");
    expect(card).toHaveTextContent("Model: OpenAI · gpt-4o");
    expect(card).not.toHaveTextContent("Leaves out");

    fireEvent.mouseLeave(ring.parentElement as HTMLElement);
    expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull();
  });

  it("opens the same card on keyboard focus and on tap, and Escape closes it", async () => {
    renderRing();
    const ring = await ringWithFill();

    fireEvent.focus(ring);
    expect(
      await screen.findByRole("region", { name: "Context usage details" }),
    ).toBeInTheDocument();
    fireEvent.blur(ring);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );

    fireEvent.click(ring);
    expect(
      await screen.findByRole("region", { name: "Context usage details" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(ring, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );
  });

  it("opens the summary of the earlier part from the card", async () => {
    renderRing();
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "View summary" }));

    const dialog = screen.getByRole("dialog", { name: "Summary of earlier messages" });
    expect(dialog).toHaveAttribute("open");
    expect(within(dialog).getByText("Older turns were about Rust ownership.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Covers the first 4 messages of this chat."),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(dialog).not.toHaveAttribute("open"));
    expect(ring).toHaveFocus();
    expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull();
  });

  it("keeps its card on the viewport edge and outside the ring wrapper", async () => {
    renderRing();
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card.parentElement).toBe(document.body);
    expect(ring.parentElement?.contains(card)).toBe(false);
    expect(card).toHaveStyle({ position: "fixed" });
  });

  it("re-measures the card when its content grows after loading", async () => {
    const callbacks: Array<{ cb: ResizeObserverCallback; observer: ResizeObserver }> = [];
    class FakeResizeObserver {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
        callbacks.push({ cb, observer: this as unknown as ResizeObserver });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    let cardHeight = 40;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("context-ring-wrap")) return rect(100, 600, 24, 24);
      if (this.classList.contains("context-card")) return rect(0, 0, 260, cardHeight);
      return rect(0, 0, 0, 0);
    });

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        const action = new URL(request.url).pathname.replace("/api/actions/", "");
        if (action !== "chat.threads.usage") {
          return Response.json({ detail: `unrouted ${action}` }, { status: 500 });
        }
        await gate;
        return Response.json(USAGE);
      }),
    );

    renderWithProviders(<ContextRing threadId="t1" />);
    const ring = await screen.findByRole("button", { name: "Context usage" });
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Reading usage");

    cardHeight = 200;
    release();
    await waitFor(() => expect(card).toHaveTextContent("This chat"));
    expect(callbacks.length).toBeGreaterThan(0);
    act(() => {
      for (const { cb, observer } of callbacks) cb([], observer);
    });
    const top = Number.parseFloat(card.style.top);
    expect(top).toBe(392);
    expect(top + cardHeight).toBeLessThanOrEqual(600 - 8);
  });

  it("keeps the card open while the pointer moves between the ring and the card", async () => {
    renderRing();
    const ring = await ringWithFill();
    const wrap = ring.parentElement as HTMLElement;
    fireEvent.mouseEnter(wrap);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    fireEvent.mouseLeave(wrap, { relatedTarget: card });
    expect(card).toBeInTheDocument();
    fireEvent.mouseEnter(card);
    fireEvent.mouseLeave(card, { relatedTarget: wrap });
    expect(card).toBeInTheDocument();
    fireEvent.mouseLeave(card);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );
  });

  it("closes every open source on a second click and stays closed when the pointer leaves", async () => {
    renderRing();
    const ring = await ringWithFill();
    act(() => ring.focus());
    expect(
      await screen.findByRole("region", { name: "Context usage details" }),
    ).toBeInTheDocument();

    fireEvent.click(ring);
    expect(screen.getByRole("region", { name: "Context usage details" })).toBeInTheDocument();
    fireEvent.click(ring);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );
    expect(ring).toHaveAttribute("aria-expanded", "false");

    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    fireEvent.click(ring);
    fireEvent.click(ring);
    fireEvent.mouseLeave(ring.parentElement as HTMLElement);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );
  });

  it("closes on Escape without dropping focus from the ring", async () => {
    renderRing();
    const ring = await ringWithFill();
    act(() => ring.focus());
    expect(
      await screen.findByRole("region", { name: "Context usage details" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(ring, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Context usage details" })).toBeNull(),
    );
    expect(ring).toHaveFocus();
  });

  it("does not close the summary when its own padding is clicked", async () => {
    renderRing();
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "View summary" }));
    const dialog = screen.getByRole("dialog", { name: "Summary of earlier messages" });
    const bounds = rect(100, 100, 300, 200);
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(bounds);

    fireEvent.click(dialog, { clientX: 110, clientY: 110 });
    expect(dialog).toHaveAttribute("open");
    fireEvent.click(dialog, { clientX: 20, clientY: 20 });
    await waitFor(() => expect(dialog).not.toHaveAttribute("open"));
  });

  it("says no usage without a price link when a failed run used no tokens", async () => {
    renderRing({
      ...USAGE,
      cost_usd: null,
      priced_runs: 0,
      unpriced_runs: 0,
      cost_note: "no usage",
    });
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Cost: no usage");
    expect(card).not.toHaveTextContent("Leaves out");
    expect(within(card).queryByRole("link", { name: "Set a price" })).toBeNull();
  });

  it("labels an unknown price and links to set one, and says how many runs are left out", async () => {
    renderRing({
      ...USAGE,
      cost_usd: null,
      priced_runs: 0,
      unpriced_runs: 2,
      cost_note: "price unknown",
    });
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Cost: price unknown");
    expect(card).toHaveTextContent("Leaves out 2 runs");
    expect(within(card).getByRole("link", { name: "Set a price" })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("says local, no charge for local runs and does not count them as left out", async () => {
    renderRing({
      ...USAGE,
      cost_usd: null,
      priced_runs: 0,
      unpriced_runs: 0,
      cost_note: "local, no charge",
    });
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Cost: local, no charge");
    expect(card).not.toHaveTextContent("Leaves out");
  });

  it("says before cost tracking for old runs and counts them as left out", async () => {
    renderRing({
      ...USAGE,
      cost_usd: null,
      priced_runs: 0,
      unpriced_runs: 1,
      cost_note: "before cost tracking",
    });
    const ring = await ringWithFill();
    fireEvent.mouseEnter(ring.parentElement as HTMLElement);
    const card = await screen.findByRole("region", { name: "Context usage details" });
    expect(card).toHaveTextContent("Cost: before cost tracking");
    expect(card).toHaveTextContent("Leaves out 1 run");
  });

  it("says so when usage cannot be read instead of showing zeros", async () => {
    stubApi({
      "chat.threads.usage": () => problem(500, "internal", "unavailable"),
    });
    renderWithProviders(<ContextRing threadId="t1" />);
    const ring = await screen.findByRole("button", { name: "Context usage" });
    expect(ring).toHaveAttribute("data-fill", "0");
    fireEvent.focus(ring);
    expect(await screen.findByText("Usage is not available.")).toBeInTheDocument();
  });
});

const MESSAGE: UIMessage = {
  id: "m1",
  role: "assistant",
  parts: [{ type: "text", text: "Plain answer" }],
};

const RUN = {
  id: "run-1",
  trigger: "chat",
  status: "succeeded",
  agent_id: "studiolo",
  subject: "t1",
  model_profile: "fast",
  steps: 0,
  input_tokens: 1200,
  output_tokens: 300,
  cache_read_tokens: 640,
  cost_usd: 0.0123,
  provider: "openai",
  model_id: "gpt-4o",
  price_version: "1.0",
  is_local: false,
  started_at: "2026-12-02T08:00:00Z",
  finished_at: "2026-12-02T08:00:05Z",
  error: null,
  step_log: [],
};

function renderAnswer(run: Record<string, unknown> = RUN) {
  const calls = stubApi({ "runs.get": () => run });
  const saved = {
    id: "m1",
    run_id: "run-1",
    agent_id: "studiolo",
    sources: [],
  } as unknown as ChatMessage;
  renderWithProviders(
    <MessageView message={MESSAGE} saved={saved} fallbackAgent="studiolo" streaming={false} />,
  );
  return calls;
}

describe("answer usage card", () => {
  it("shows model, tokens in, cached, tokens out and the estimate on hover or focus only", async () => {
    const calls = renderAnswer();
    const wrapper = (await screen.findByText("Plain answer")).closest(".answer-wrap");
    expect(wrapper).not.toBeNull();
    await waitFor(() => expect(calls.some((c) => c.action === "runs.get")).toBe(true));
    expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull();

    fireEvent.mouseEnter(wrapper as HTMLElement);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    expect(within(card).getByText("Model").nextElementSibling).toHaveTextContent("OpenAI · gpt-4o");
    expect(within(card).getByText("Tokens in").nextElementSibling).toHaveTextContent("1,200");
    expect(within(card).getByText("Cached").nextElementSibling).toHaveTextContent("640");
    expect(within(card).getByText("Tokens out").nextElementSibling).toHaveTextContent("300");
    expect(within(card).getByText("Cost").nextElementSibling).toHaveTextContent("$0.0123 estimate");

    fireEvent.mouseLeave(wrapper as HTMLElement);
    expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull();

    fireEvent.focus(wrapper as HTMLElement);
    expect(await screen.findByRole("region", { name: "Answer usage" })).toBeInTheDocument();
    fireEvent.blur(wrapper as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull());
  });

  it.each([
    ["local, no charge", { cost_usd: null, is_local: true }],
    [
      "before cost tracking",
      { cost_usd: null, is_local: null, price_version: null, finished_at: "2026-12-02T08:00:05Z" },
    ],
    ["price unknown", { cost_usd: null, is_local: false }],
  ])("reads %s when the answer has no estimate", async (label, over) => {
    renderAnswer({ ...RUN, ...over });
    const wrapper = (await screen.findByText("Plain answer")).closest(".answer-wrap");
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    fireEvent.mouseEnter(wrapper as HTMLElement);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    expect(within(card).getByText("Cost").nextElementSibling).toHaveTextContent(label);
  });

  it("shows a dash when the cached token count is unknown", async () => {
    renderAnswer({ ...RUN, cache_read_tokens: null });
    const wrapper = (await screen.findByText("Plain answer")).closest(".answer-wrap");
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    fireEvent.mouseEnter(wrapper as HTMLElement);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    const cached = within(card).getByText("Cached").nextElementSibling;
    expect(cached).toHaveTextContent("—");
    expect(cached).not.toHaveTextContent("0");
  });

  it("portals the card, links it to the answer and keeps it inside the viewport", async () => {
    renderAnswer();
    const wrapper = (await screen.findByText("Plain answer")).closest(
      ".answer-wrap",
    ) as HTMLElement;
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    fireEvent.mouseEnter(wrapper);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    expect(wrapper).toHaveAttribute("aria-describedby", card.id);
    expect(wrapper).toHaveAttribute("aria-controls", card.id);
    expect(wrapper.contains(card)).toBe(false);
    expect(card.parentElement).toBe(document.body);
    expect(card).toHaveStyle({ position: "fixed" });
  });

  it("keeps the card visible when the answer is taller than the scrollport and scrolled", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("answer-wrap")) return rect(100, -400, 500, 1200);
      if (this.classList.contains("answer-usage")) return rect(0, 0, 260, 140);
      return rect(0, 0, 0, 0);
    });
    renderAnswer();
    const wrapper = (await screen.findByText("Plain answer")).closest(
      ".answer-wrap",
    ) as HTMLElement;
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    fireEvent.mouseEnter(wrapper);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    expect(card).toHaveStyle({ top: "8px", left: "100px" });
  });

  it("flips the card below the answer when there is no room above", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("answer-wrap")) return rect(100, 100, 500, 40);
      if (this.classList.contains("answer-usage")) return rect(0, 0, 260, 140);
      return rect(0, 0, 0, 0);
    });
    renderAnswer();
    const wrapper = (await screen.findByText("Plain answer")).closest(
      ".answer-wrap",
    ) as HTMLElement;
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    fireEvent.mouseEnter(wrapper);
    const card = await screen.findByRole("region", { name: "Answer usage" });
    expect(card).toHaveClass("below");
    expect(card).toHaveStyle({ top: "148px" });
  });

  it("closes on Escape while keeping focus, and toggles on click with outside dismissal", async () => {
    renderAnswer();
    const wrapper = (await screen.findByText("Plain answer")).closest(
      ".answer-wrap",
    ) as HTMLElement;
    await waitFor(() => expect(wrapper).toHaveAttribute("tabindex", "0"));
    act(() => wrapper.focus());
    expect(await screen.findByRole("region", { name: "Answer usage" })).toBeInTheDocument();

    fireEvent.keyDown(wrapper, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull());
    expect(wrapper).toHaveFocus();

    fireEvent.click(wrapper);
    expect(screen.getByRole("region", { name: "Answer usage" })).toBeInTheDocument();
    fireEvent.click(wrapper);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull());

    fireEvent.click(wrapper);
    expect(screen.getByRole("region", { name: "Answer usage" })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Answer usage" })).toBeNull());
  });
});
