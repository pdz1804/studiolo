import { describe, expect, it } from "vitest";
import type { ApprovalRecord, WeekCountsOutput, WeekStripDay } from "../../api/actions";
import { task } from "../board/board-fixtures";
import {
  dueTasks,
  goalRows,
  nextAction,
  oldestApproval,
  overdueTask,
  recallDueLabel,
  recallRepsLabel,
  stripDayCells,
  stripDayLabel,
  taskDueLabel,
  weekStats,
} from "./today-logic";

const NOW = new Date(2026, 11, 22, 10, 0);

const WEEK: WeekCountsOutput = {
  notes_accepted: 10,
  reviews_finished: 5,
  goals: {
    links_kept: { value: 0, target: 10 },
    captures_accepted: { value: null, total: 0, target_percent: 70 },
    tasks_linked: { value: null, total: 0, target_percent: 40 },
    notes_by_agents: { value: null, total: 0, target_percent: 20 },
    weekly_digest: { value: 0, target: 4 },
  },
  week_strip: [],
};

const approval = (over: Partial<ApprovalRecord>): ApprovalRecord => ({
  id: "approval-1",
  action: "library.notes.update",
  action_version: 1,
  surface: "agent",
  actor: "agent:librarian",
  tainted: false,
  status: "pending",
  input: {},
  created_at: "2026-12-22T08:00:00Z",
  summary: null,
  ...over,
});

const stripDay = (over: Partial<WeekStripDay>): WeekStripDay => ({
  date: "2026-12-22",
  links_kept: 0,
  recalls: 0,
  tasks_done: 0,
  drafts_waiting: null,
  overdue_tasks: null,
  digest_slot: null,
  ...over,
});

describe("tasks due", () => {
  it("keeps open tasks due today or earlier, earliest first", () => {
    const earlier = task({ title: "earlier", due: "2026-12-20", column: "todo" });
    const today = task({ title: "today", due: "2026-12-22", column: "doing" });
    const sameDay = task({ title: "same day", due: "2026-12-22", column: "inbox" });
    const later = task({ title: "later", due: "2026-12-23", column: "todo" });
    const done = task({ title: "done", due: "2026-12-21", column: "done" });
    const undated = task({ title: "undated", due: null, column: "todo" });
    expect(
      dueTasks([today, done, sameDay, later, undated, earlier], NOW).map((t) => t.title),
    ).toEqual(["earlier", "today", "same day"]);
  });

  it("picks the earliest-due overdue task and keeps board order for ties", () => {
    const first = task({ title: "first", due: "2026-12-20", column: "todo" });
    const second = task({ title: "second", due: "2026-12-20", column: "doing" });
    const later = task({ title: "later", due: "2026-12-21", column: "todo" });
    const today = task({ title: "today", due: "2026-12-22", column: "todo" });
    const done = task({ title: "done", due: "2026-12-19", column: "done" });
    expect(overdueTask([later, done, first, today, second], NOW)?.title).toBe("first");
    expect(overdueTask([later, done, second, today, first], NOW)?.title).toBe("second");
    expect(overdueTask([today, done], NOW)).toBeNull();
  });

  it("says overdue in words and today plainly", () => {
    expect(taskDueLabel("2026-12-20", "todo", NOW)).toMatch(/^Overdue · /);
    expect(taskDueLabel("2026-12-22", "todo", NOW)).toBe("Due today");
  });
});

describe("review labels", () => {
  it("labels a due note by its date and how often it was reviewed", () => {
    expect(recallDueLabel({ due_on: "2026-12-22" }, "2026-12-22")).toBe("Due today");
    expect(recallDueLabel({ due_on: "2026-12-20" }, "2026-12-22")).toMatch(/^Due /);
    expect(recallRepsLabel(0)).toBe("Never reviewed");
    expect(recallRepsLabel(1)).toBe("1 review done");
    expect(recallRepsLabel(3)).toBe("3 reviews done");
  });
});

describe("next action", () => {
  const overdue = task({ title: "Overdue", due: "2026-12-20", column: "todo" });

  it("takes the oldest pending approval first, then the task, drafts and recall", () => {
    const older = approval({ id: "old", created_at: "2026-12-21T09:00:00Z" });
    const newer = approval({ id: "new", created_at: "2026-12-22T09:00:00Z" });
    expect(oldestApproval([newer, older])?.id).toBe("old");
    const base = {
      approvals: [],
      approvalsTotal: 0,
      tasks: [overdue],
      tasksTotal: 1,
      draftsTotal: 2,
      dueTotal: 3,
      now: NOW,
    };
    expect(nextAction({ ...base, approvals: [newer, older], approvalsTotal: 2 })).toEqual({
      kind: "approval",
      approval: older,
    });
    expect(nextAction(base)).toEqual({ kind: "overdue", task: overdue });
    expect(nextAction({ ...base, tasks: [], tasksTotal: 0 })).toEqual({
      kind: "drafts",
      count: 2,
    });
    expect(nextAction({ ...base, tasks: [], tasksTotal: 0, draftsTotal: 0 })).toEqual({
      kind: "recall",
      count: 3,
    });
    expect(nextAction({ ...base, tasks: [], tasksTotal: 0, draftsTotal: 0, dueTotal: 0 })).toEqual({
      kind: "empty",
    });
  });

  it("falls back to neutral counts when a page does not hold every row", () => {
    const overdue = task({ title: "Overdue", due: "2026-12-20", column: "todo" });
    const pending = approval({ id: "newer", created_at: "2026-12-22T09:00:00Z" });
    expect(
      nextAction({
        approvals: [pending],
        approvalsTotal: 101,
        tasks: [overdue],
        tasksTotal: 1,
        draftsTotal: 0,
        dueTotal: 0,
        now: NOW,
      }),
    ).toEqual({ kind: "approvals", count: 101 });
    expect(
      nextAction({
        approvals: [],
        approvalsTotal: 0,
        tasks: [overdue],
        tasksTotal: 201,
        draftsTotal: 3,
        dueTotal: 4,
        now: NOW,
      }),
    ).toEqual({ kind: "tasks", count: 201 });
  });
});

describe("week counts", () => {
  it("names both numbers in the order the page shows them", () => {
    expect(weekStats(WEEK)).toEqual([
      { label: "Notes accepted", value: 10 },
      { label: "Reviews finished", value: 5 },
    ]);
  });

  it("shows goals from the backend values and says unknown when a ratio has no records", () => {
    const rows = goalRows({
      links_kept: { value: 12, target: 10 },
      captures_accepted: { value: 8, total: 12, target_percent: 70 },
      tasks_linked: { value: null, total: 0, target_percent: 40 },
      notes_by_agents: { value: 3, total: 20, target_percent: 20 },
      weekly_digest: { value: 3, target: 4 },
    });
    expect(rows).toEqual([
      {
        key: "links_kept",
        label: "Links kept",
        value: "12 / 10",
        detail: null,
        percent: 100,
        met: true,
      },
      {
        key: "captures_accepted",
        label: "Captures accepted",
        value: "66% / 70%",
        detail: "8 of 12",
        percent: 66,
        met: false,
      },
      {
        key: "tasks_linked",
        label: "Tasks linked to a note",
        value: "unknown",
        detail: null,
        percent: null,
        met: false,
      },
      {
        key: "notes_by_agents",
        label: "Notes written by agents",
        value: "15% / 20%",
        detail: "3 of 20",
        percent: 15,
        met: false,
      },
      {
        key: "weekly_digest",
        label: "Weekly digest",
        value: "3 / 4",
        detail: null,
        percent: 75,
        met: false,
      },
    ]);
  });

  it("compares a ratio against its exact share and floors the shown percentage", () => {
    const rows = goalRows({
      links_kept: { value: 0, target: 10 },
      captures_accepted: { value: 23, total: 33, target_percent: 70 },
      tasks_linked: { value: 19, total: 48, target_percent: 40 },
      notes_by_agents: { value: 14, total: 71, target_percent: 20 },
      weekly_digest: { value: 0, target: 4 },
    });
    expect(rows[1]).toMatchObject({ value: "69% / 70%", percent: 69, met: false });
    expect(rows[2]).toMatchObject({ value: "39% / 40%", percent: 39, met: false });
    expect(rows[3]).toMatchObject({ value: "19% / 20%", percent: 19, met: false });
  });

  it("keeps exact whole-number percentages from losing a point to float error", () => {
    const rows = goalRows({
      links_kept: { value: 0, target: 10 },
      captures_accepted: { value: 29, total: 100, target_percent: 70 },
      tasks_linked: { value: 57, total: 100, target_percent: 40 },
      notes_by_agents: { value: 58, total: 100, target_percent: 20 },
      weekly_digest: { value: 0, target: 4 },
    });
    expect(rows[1]).toMatchObject({ value: "29% / 70%", percent: 29, met: false });
    expect(rows[2]).toMatchObject({ value: "57% / 40%", percent: 57, met: true });
    expect(rows[3]).toMatchObject({ value: "58% / 20%", percent: 58, met: true });
  });

  const empty = {
    links_kept: null,
    recalls: null,
    tasks_done: null,
    drafts_waiting: null,
    overdue_tasks: null,
    digest_slot: null,
  };
  const facts = (day: WeekStripDay, today: string) =>
    stripDayCells(day, today).map((cell) => [cell.label, cell.value]);

  it("says unknown, never zero, for a number that is expected today but missing", () => {
    expect(facts(stripDay({ ...empty, date: "2026-12-22" }), "2026-12-22")).toEqual([
      ["Links kept", "unknown"],
      ["Recalls", "unknown"],
      ["Tasks done", "unknown"],
      ["Drafts waiting", "unknown"],
      ["Overdue tasks", "unknown"],
    ]);
  });

  it("leaves out the snapshot counts and the digest on a past day", () => {
    const past = stripDay({ ...empty, date: "2026-12-21", links_kept: 0, tasks_done: 2 });
    expect(facts(past, "2026-12-22")).toEqual([
      ["Links kept", "0"],
      ["Recalls", "unknown"],
      ["Tasks done", "2"],
    ]);
  });

  it("has nothing for a future day except a scheduled digest", () => {
    expect(facts(stripDay({ ...empty, date: "2026-12-26" }), "2026-12-22")).toEqual([]);
    const sunday = stripDay({
      ...empty,
      date: "2026-12-27",
      digest_slot: "2026-12-27T20:00:00+07:00",
    });
    expect(facts(sunday, "2026-12-22")).toEqual([["Digest", "20:00"]]);
  });

  it("shows every recorded value today, zero included", () => {
    const today = stripDay({
      date: "2026-12-22",
      links_kept: 2,
      recalls: 0,
      tasks_done: 1,
      drafts_waiting: 3,
      overdue_tasks: 0,
      digest_slot: null,
    });
    expect(facts(today, "2026-12-22").map(([, value]) => value)).toEqual(["2", "0", "1", "3", "0"]);
  });

  it("names a strip day by short weekday and day of month", () => {
    expect(stripDayLabel("2026-12-21")).toBe("Mon 21");
    expect(stripDayLabel("2027-01-03")).toBe("Sun 3");
  });
});
