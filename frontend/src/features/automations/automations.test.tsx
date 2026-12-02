import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationRecord } from "../../api/actions";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AutomationBuilder } from "./automation-builder";
import { AutomationDetail } from "./automation-detail";

afterEach(() => vi.unstubAllGlobals());

const auto = (over: Partial<AutomationRecord> = {}): AutomationRecord => ({
  id: "a-1",
  name: "Sunday digest",
  enabled: true,
  kind: "cron",
  cron: "0 20 * * 0",
  topic: null,
  watch_path: null,
  agent_id: "digest-clerk",
  skill: "weekly-digest",
  prompt: "",
  next_run_at: "2026-12-06T20:00:00+07:00",
  last_run_at: "2026-11-29T20:00:00+07:00",
  last_status: "failed",
  last_error: "The provider says you are over your rate limit or quota.",
  created: "2026-11-01T08:00:00+07:00",
  updated: "2026-11-01T08:00:00+07:00",
  ...over,
});

const run = (over: Record<string, unknown> = {}) => ({
  id: "r-1",
  automation_id: "a-1",
  trigger_text: "schedule 0 20 * * 0 (slot 2026-11-29T20:00:00+07:00)",
  status: "failed",
  attempt: 4,
  run_id: null,
  created_at: "2026-11-29T20:00:00+07:00",
  started_at: null,
  finished_at: "2026-11-29T20:11:00+07:00",
  retry_at: null,
  error: "The provider says you are over your rate limit or quota.",
  summary: null,
  ...over,
});

describe("AutomationDetail", () => {
  it("shows the next run, the last error as a sentence and every attempt", async () => {
    stubApi({
      "automations.runs": () => ({
        runs: [
          run(),
          run({ id: "r-2", status: "retrying", attempt: 2, retry_at: "2026-12-06T20:00:30+07:00" }),
          run({ id: "r-3", status: "succeeded", summary: "The digest is waiting in To review." }),
        ],
      }),
    });
    renderWithProviders(
      <AutomationDetail auto={auto()} schedulerRunning onEdit={() => {}} onOpen={() => {}} />,
    );
    expect(await screen.findByText("Every Sunday at 20:00")).toBeInTheDocument();
    expect(screen.getAllByText(/over your rate limit/).length).toBeGreaterThan(0);
    const list = await screen.findByRole("list", { name: "Runs of this automation" });
    expect(list).toHaveTextContent("failed");
    expect(list).toHaveTextContent("will try again");
    expect(list).toHaveTextContent("try 4");
    expect(list).toHaveTextContent("The digest is waiting in To review.");
  });

  it("runs now through the action, and explains when the app is not the one running", async () => {
    const calls = stubApi({
      "automations.runs": () => ({ runs: [] }),
      "automations.run_now": () => ({ run: run({ status: "queued" }) }),
      "automations.list": () => ({
        automations: [],
        trashed: [],
        topics: [],
        scheduler_running: true,
      }),
    });
    renderWithProviders(
      <AutomationDetail auto={auto()} schedulerRunning onEdit={() => {}} onOpen={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "automations.run_now")?.body).toEqual({ id: "a-1" }),
    );
  });

  it("disables Run now when nothing is running the schedule", async () => {
    stubApi({ "automations.runs": () => ({ runs: [] }) });
    renderWithProviders(
      <AutomationDetail
        auto={auto({ last_error: null, last_status: null, last_run_at: null })}
        schedulerRunning={false}
        onEdit={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(await screen.findByRole("button", { name: "Run now" })).toBeDisabled();
    expect(screen.getByText(/only while Studiolo is open/)).toBeInTheDocument();
    expect(await screen.findByText(/has not run yet/)).toBeInTheDocument();
  });
});

describe("AutomationBuilder", () => {
  const agents = {
    agents: [
      {
        id: "librarian",
        tier: "system",
        enabled: true,
        spec: { id: "librarian", name: "Librarian" },
      },
    ],
    trashed: [],
    grantable: [],
  };
  const skills = {
    skills: [{ id: "weekly-digest", tier: "system", manifest: { name: "weekly-digest" } }],
    trashed: [],
    grantable: [],
  };

  it("needs a skill or a prompt, then saves a schedule", async () => {
    const calls = stubApi({
      "agents.list": () => agents,
      "skills.list": () => skills,
      "automations.save": (body) => auto({ ...(body as object) } as Partial<AutomationRecord>),
      "automations.list": () => ({
        automations: [],
        trashed: [],
        topics: [],
        scheduler_running: true,
      }),
    });
    const onSaved = vi.fn();
    renderWithProviders(
      <AutomationBuilder topics={["capture.failed"]} onSaved={onSaved} onCancel={() => {}} />,
    );
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Create automation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pick a skill or write");
    expect(calls.find((c) => c.action === "automations.save")).toBeUndefined();

    fireEvent.change(await screen.findByLabelText("Skill"), { target: { value: "weekly-digest" } });
    fireEvent.click(screen.getByRole("button", { name: "Create automation" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.find((c) => c.action === "automations.save")?.body).toMatchObject({
      name: "Morning",
      kind: "cron",
      cron: "0 8 * * *",
      topic: null,
      skill: "weekly-digest",
      agent_id: "librarian",
    });
  });

  it("offers the app events and the vault path for the other triggers", async () => {
    stubApi({ "agents.list": () => agents, "skills.list": () => skills });
    renderWithProviders(
      <AutomationBuilder
        topics={["capture.failed", "task.moved"]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(await screen.findByLabelText("What starts it"), {
      target: { value: "event" },
    });
    expect(screen.getByRole("option", { name: "A capture fails" })).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "A task is moved on the Board" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("What starts it"), { target: { value: "file" } });
    expect(screen.getByLabelText("Folder or file in your vault")).toBeInTheDocument();
  });
});
