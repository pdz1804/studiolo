import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProfileView, ReviewItem } from "../../api/actions";
import { type Calls, renderWithProviders, stubApi } from "../../test/api-stub";
import { FirstRunGuide } from "./first-run-guide";

afterEach(() => vi.unstubAllGlobals());

const profile = (over: Partial<ProfileView> = {}): ProfileView => ({
  name: "fast",
  provider: "openai",
  model: "gpt-e2e",
  source: "database",
  key_set: true,
  needs_key: true,
  usable: true,
  ...over,
});

const draft = (over: Partial<ReviewItem> = {}): ReviewItem => ({
  id: "draft-1",
  status: "pending",
  title: "A first draft",
  body: "Body",
  tags: [],
  source_url: "https://example.test/page",
  snapshot_id: null,
  run_id: null,
  author: "agent:distiller",
  tainted: true,
  writer: "app_agent",
  created: "2026-12-22T08:00:00Z",
  ...over,
});

function stubInstall(options: {
  status?: "open" | "finished" | "dismissed";
  profiles?: ProfileView[];
  notes?: number;
  drafts?: ReviewItem[];
}) {
  let status = options.status ?? "open";
  return stubApi({
    "settings.first_run.get": () => ({ status }),
    "settings.first_run.set": (body) => {
      status = (body as { status: "open" | "finished" | "dismissed" }).status;
      return { status };
    },
    "profiles.list": () => ({ profiles: options.profiles ?? [], keys: {} }),
    "library.notes.list": () => ({ notes: [], total: options.notes ?? 0 }),
    "library.review.list": () => ({
      items: options.drafts ?? [],
      total: (options.drafts ?? []).length,
    }),
  });
}

const readActions = [
  "settings.first_run.get",
  "profiles.list",
  "library.notes.list",
  "library.review.list",
];

async function settleReads(calls: Calls) {
  await waitFor(() => {
    const actions = calls.map((call) => call.action);
    for (const action of readActions) expect(actions).toContain(action);
  });
  await act(async () => {});
}

function step(title: string) {
  const item = screen.getByText(title).closest("li");
  if (!item) throw new Error(`No step titled ${title}`);
  return item;
}

it("shows the three steps to do on an empty install with no key", async () => {
  stubInstall({});
  renderWithProviders(<FirstRunGuide />);
  const guide = await screen.findByRole("region", { name: "Get started" });
  expect(within(guide).getByRole("link", { name: "Set up a model" })).toHaveAttribute(
    "href",
    "/settings",
  );
  expect(within(guide).getByRole("link", { name: "Open review inbox" })).toHaveAttribute(
    "href",
    "/library?c=review",
  );
  expect(within(guide).getByRole("button", { name: "Skip guide" })).toBeEnabled();
  expect(step("Set up a model key")).toHaveTextContent("To do");
  expect(step("Capture your first link")).toHaveTextContent("To do");
  expect(step("Accept your first draft")).toHaveTextContent("To do");
});

it("ticks the key step when a model profile can work", async () => {
  stubInstall({ profiles: [profile()] });
  renderWithProviders(<FirstRunGuide />);
  const guide = await screen.findByRole("region", { name: "Get started" });
  expect(within(guide).getByText("Set up a model key").closest("li")).toHaveTextContent("Done");
  expect(step("Capture your first link")).toHaveTextContent("To do");
  expect(step("Accept your first draft")).toHaveTextContent("To do");
});

it("keeps the key step open when a saved profile has no key yet", async () => {
  stubInstall({ profiles: [profile({ usable: false, key_set: false })] });
  renderWithProviders(<FirstRunGuide />);
  await screen.findByRole("region", { name: "Get started" });
  expect(step("Set up a model key")).toHaveTextContent("To do");
});

it("ticks the link step when a draft waits to be accepted", async () => {
  stubInstall({ profiles: [profile()], drafts: [draft()] });
  renderWithProviders(<FirstRunGuide />);
  const guide = await screen.findByRole("region", { name: "Get started" });
  expect(within(guide).getByText("Capture your first link").closest("li")).toHaveTextContent(
    "Done",
  );
  expect(step("Accept your first draft")).toHaveTextContent("To do");
});

it("hides the guide when it was dismissed or finished", async () => {
  const dismissedCalls = stubInstall({ status: "dismissed" });
  const { unmount } = renderWithProviders(<FirstRunGuide />);
  await settleReads(dismissedCalls);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await act(async () => {});
  expect(dismissedCalls.some((call) => call.action === "settings.first_run.set")).toBe(false);
  unmount();

  const calls = stubInstall({ status: "finished" });
  renderWithProviders(<FirstRunGuide />);
  await settleReads(calls);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await act(async () => {});
  expect(calls.some((call) => call.action === "settings.first_run.set")).toBe(false);
});

it("dismisses the guide when skipped", async () => {
  const calls = stubInstall({});
  renderWithProviders(<FirstRunGuide />);
  fireEvent.click(await screen.findByRole("button", { name: "Skip guide" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument(),
  );
  const saves = calls.filter((call) => call.action === "settings.first_run.set");
  expect(saves).toEqual([{ action: "settings.first_run.set", body: { status: "dismissed" } }]);
});

it("marks the guide finished and hides it once all three steps are done", async () => {
  const calls = stubInstall({ profiles: [profile()], notes: 1 });
  renderWithProviders(<FirstRunGuide />);
  await settleReads(calls);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await waitFor(() =>
    expect(calls.filter((call) => call.action === "settings.first_run.set")).toEqual([
      { action: "settings.first_run.set", body: { status: "finished" } },
    ]),
  );
  await act(async () => {});
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
});

it("moves focus to the capture field after skipping the guide", async () => {
  stubInstall({});
  renderWithProviders(
    <>
      <input id="cap" aria-label="Link to capture" />
      <FirstRunGuide />
    </>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Skip guide" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(screen.getByLabelText("Link to capture")).toHaveFocus());
});

it("moves focus to the capture field from the link step", async () => {
  stubInstall({});
  renderWithProviders(
    <>
      <input id="cap" aria-label="Link to capture" />
      <FirstRunGuide />
    </>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Focus capture field" }));
  expect(screen.getByLabelText("Link to capture")).toHaveFocus();
});
