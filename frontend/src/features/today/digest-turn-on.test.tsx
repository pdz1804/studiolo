import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AutomationRecord } from "../../api/actions";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { DigestTurnOn } from "./digest-turn-on";

afterEach(() => vi.unstubAllGlobals());

const digest = (over: Partial<AutomationRecord> = {}): AutomationRecord => ({
  id: "a-digest",
  name: "Weekly digest",
  enabled: true,
  kind: "cron",
  cron: "0 20 * * 0",
  topic: null,
  watch_path: null,
  agent_id: "digest-clerk",
  skill: "weekly-digest",
  prompt: "",
  next_run_at: null,
  last_run_at: null,
  last_status: null,
  last_error: null,
  deleted_at: null,
  created: "2026-12-22T08:00:00Z",
  updated: "2026-12-22T08:00:00Z",
  ...over,
});

const listOf = (automations: AutomationRecord[]) => ({
  automations,
  trashed: [],
  topics: [],
  scheduler_running: true,
});

it("shows a loading state until the automations arrive", async () => {
  let resolveList!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveList = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => pending),
  );

  renderWithProviders(<DigestTurnOn />);
  expect(await screen.findByText("Loading weekly digest")).toBeInTheDocument();
  resolveList(Response.json(listOf([])));
  expect(await screen.findByRole("button", { name: "Turn on weekly digest" })).toBeEnabled();
});

it("shows a load error with a retry that refetches", async () => {
  let attempts = 0;
  const calls = stubApi({
    "automations.list": () => {
      attempts += 1;
      if (attempts === 1) return problem(500, "INTERNAL", "Automations are down");
      return listOf([]);
    },
  });

  renderWithProviders(<DigestTurnOn />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Automations are down");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Turn on weekly digest" })).toBeEnabled();
  expect(calls.filter((call) => call.action === "automations.list")).toHaveLength(2);
});

it("turns the digest on once, even when the button is clicked twice quickly", async () => {
  let automations: AutomationRecord[] = [];
  const calls = stubApi({
    "automations.list": () => listOf(automations),
    "automations.save": (body) => {
      const saved = digest({ ...(body as Partial<AutomationRecord>), id: "a-new" });
      automations = [saved];
      return saved;
    },
  });

  renderWithProviders(<DigestTurnOn />);
  const button = await screen.findByRole("button", { name: "Turn on weekly digest" });
  fireEvent.click(button);
  fireEvent.click(button);

  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("On");
  expect(screen.queryByRole("button", { name: "Turn on weekly digest" })).toBeNull();
  const saves = calls.filter((call) => call.action === "automations.save");
  expect(saves).toHaveLength(1);
  expect(saves[0]?.body).toMatchObject({
    id: null,
    name: "Weekly digest",
    kind: "cron",
    cron: "0 20 * * 0",
    topic: null,
    watch_path: null,
    agent_id: "digest-clerk",
    skill: "weekly-digest",
    prompt: "",
  });
  await waitFor(() =>
    expect(
      calls.filter((call) => call.action === "automations.list").length,
    ).toBeGreaterThanOrEqual(2),
  );
});

it("shows On when the save fails after the server already stored the digest", async () => {
  let automations: AutomationRecord[] = [];
  const calls = stubApi({
    "automations.list": () => listOf(automations),
    "automations.save": (body) => {
      automations = [digest({ ...(body as Partial<AutomationRecord>), id: "a-new" })];
      return problem(500, "INTERNAL", "Response was lost");
    },
  });

  renderWithProviders(<DigestTurnOn />);
  fireEvent.click(await screen.findByRole("button", { name: "Turn on weekly digest" }));

  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("On");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Turn on weekly digest" })).toBeNull();
  expect(calls.filter((call) => call.action === "automations.save")).toHaveLength(1);
});

it("refreshes and shows On when the server refuses a second digest", async () => {
  let automations: AutomationRecord[] = [];
  const calls = stubApi({
    "automations.list": () => listOf(automations),
    "automations.save": () => {
      automations = [digest({ id: "a-other-tab" })];
      return problem(409, "CONFLICT", "the weekly digest is already turned on");
    },
  });

  renderWithProviders(<DigestTurnOn />);
  fireEvent.click(await screen.findByRole("button", { name: "Turn on weekly digest" }));

  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("On");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(calls.filter((call) => call.action === "automations.save")).toHaveLength(1);
});

it("shows Off when the digest exists but is switched off", async () => {
  stubApi({ "automations.list": () => listOf([digest({ enabled: false })]) });

  renderWithProviders(<DigestTurnOn />);
  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("Off");
  expect(screen.queryByRole("button", { name: "Turn on weekly digest" })).toBeNull();
});

it("shows On and no button when the digest already exists", async () => {
  const calls = stubApi({
    "automations.list": () => listOf([digest({ name: "Sunday summary" })]),
  });

  renderWithProviders(<DigestTurnOn />);
  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("On");
  expect(screen.queryByRole("button", { name: "Turn on weekly digest" })).toBeNull();
  expect(calls.find((call) => call.action === "automations.save")).toBeUndefined();
});

it("keeps the button available to retry after a save error", async () => {
  let automations: AutomationRecord[] = [];
  let attempts = 0;
  stubApi({
    "automations.list": () => listOf(automations),
    "automations.save": (body) => {
      attempts += 1;
      if (attempts === 1) return problem(500, "INTERNAL", "Could not save the digest");
      const saved = digest({ ...(body as Partial<AutomationRecord>), id: "a-new" });
      automations = [saved];
      return saved;
    },
  });

  renderWithProviders(<DigestTurnOn />);
  const button = await screen.findByRole("button", { name: "Turn on weekly digest" });
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the digest");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Turn on weekly digest" })).toBeEnabled(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Turn on weekly digest" }));
  expect(await screen.findByRole("group", { name: "Weekly digest" })).toHaveTextContent("On");
  expect(attempts).toBe(2);
});
