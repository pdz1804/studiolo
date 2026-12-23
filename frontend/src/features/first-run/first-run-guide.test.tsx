import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProfileView, ReviewItem } from "../../api/actions";
import { type Calls, type Handler, renderWithProviders, stubApi } from "../../test/api-stub";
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

const readActions = [
  "settings.first_run.get",
  "profiles.list",
  "library.notes.list",
  "library.review.list",
];

function stubInstall(options: {
  status?: "open" | "finished" | "dismissed";
  profiles?: ProfileView[];
  notes?: number;
  drafts?: ReviewItem[];
}) {
  let status = options.status ?? "open";
  const resolved: string[] = [];
  const routes: Record<string, Handler> = {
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
  };
  for (const action of readActions) {
    const handler = routes[action];
    if (!handler) throw new Error(`No stub for ${action}`);
    routes[action] = (body) => {
      const result = handler(body);
      resolved.push(action);
      return result;
    };
  }
  const calls = stubApi(routes);
  return { calls, resolved };
}

function requested(calls: Calls, action: string) {
  return calls.some((call) => call.action === action);
}

async function settleReads({ calls, resolved }: ReturnType<typeof stubInstall>) {
  await waitFor(() => {
    for (const action of readActions) {
      expect(requested(calls, action)).toBe(true);
      expect(resolved).toContain(action);
    }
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
  const dismissed = stubInstall({ status: "dismissed" });
  const { unmount } = renderWithProviders(<FirstRunGuide />);
  await settleReads(dismissed);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await act(async () => {});
  expect(requested(dismissed.calls, "settings.first_run.set")).toBe(false);
  unmount();

  const finished = stubInstall({ status: "finished" });
  renderWithProviders(<FirstRunGuide />);
  await settleReads(finished);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await act(async () => {});
  expect(requested(finished.calls, "settings.first_run.set")).toBe(false);
});

it("dismisses the guide when skipped", async () => {
  const { calls } = stubInstall({});
  renderWithProviders(<FirstRunGuide />);
  fireEvent.click(await screen.findByRole("button", { name: "Skip guide" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument(),
  );
  const saves = calls.filter((call) => call.action === "settings.first_run.set");
  expect(saves).toEqual([{ action: "settings.first_run.set", body: { status: "dismissed" } }]);
});

it("marks the guide finished and hides it once all three steps are done", async () => {
  const install = stubInstall({ profiles: [profile()], notes: 1 });
  renderWithProviders(<FirstRunGuide />);
  await settleReads(install);
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
  await waitFor(() =>
    expect(install.calls.filter((call) => call.action === "settings.first_run.set")).toEqual([
      { action: "settings.first_run.set", body: { status: "finished" } },
    ]),
  );
  await act(async () => {});
  expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument();
});

it("moves focus to the capture field when a keyboard user skips the guide", async () => {
  stubInstall({});
  renderWithProviders(
    <>
      <input id="cap" aria-label="Link to capture" />
      <FirstRunGuide />
    </>,
  );
  const skip = await screen.findByRole("button", { name: "Skip guide" });
  skip.focus();
  fireEvent.click(skip);
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(screen.getByLabelText("Link to capture")).toHaveFocus());
});

it("falls back to the view heading after skipping when no capture field exists", async () => {
  stubInstall({});
  renderWithProviders(
    <>
      <h1 tabIndex={-1} data-list-heading>
        Library
      </h1>
      <FirstRunGuide />
    </>,
  );
  const skip = await screen.findByRole("button", { name: "Skip guide" });
  skip.focus();
  fireEvent.click(skip);
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(screen.getByRole("heading", { name: "Library" })).toHaveFocus());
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
