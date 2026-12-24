import type {
  ApprovalRecord,
  RecallItem,
  TaskSummary,
  WeekCountGoal,
  WeekCountsOutput,
  WeekGoals,
  WeekRatioGoal,
  WeekStripDay,
} from "../../api/actions";
import { formatDue, localDay } from "../board/board-logic";

/** Open tasks due on or before today, earliest due first, keeping board order for the same day. */
export function dueTasks(tasks: readonly TaskSummary[], now: Date): TaskSummary[] {
  const today = localDay(now);
  return tasks
    .filter((t) => t.column !== "done" && t.due !== null && t.due <= today)
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
}

/** The earliest-due live task whose due date is before today; ties keep board order. */
export function overdueTask(tasks: readonly TaskSummary[], now: Date): TaskSummary | null {
  const today = localDay(now);
  let found: TaskSummary | null = null;
  let foundDue = "";
  for (const task of tasks) {
    if (task.column === "done" || task.due === null || task.due >= today) continue;
    if (found === null || task.due < foundDue) {
      found = task;
      foundDue = task.due;
    }
  }
  return found;
}

/** The first waiting approval that was created, whatever order the list arrived in. */
export function oldestApproval(approvals: readonly ApprovalRecord[]): ApprovalRecord | null {
  let oldest: ApprovalRecord | null = null;
  for (const approval of approvals) {
    if (oldest === null || approval.created_at < oldest.created_at) oldest = approval;
  }
  return oldest;
}

export type NextAction =
  | { kind: "approval"; approval: ApprovalRecord }
  | { kind: "approvals"; count: number }
  | { kind: "overdue"; task: TaskSummary }
  | { kind: "tasks"; count: number }
  | { kind: "drafts"; count: number }
  | { kind: "recall"; count: number }
  | { kind: "empty" };

export function nextAction(input: {
  approvals: readonly ApprovalRecord[];
  approvalsTotal: number;
  tasks: readonly TaskSummary[];
  tasksTotal: number;
  draftsTotal: number;
  dueTotal: number;
  now: Date;
}): NextAction {
  if (input.approvalsTotal > input.approvals.length) {
    return { kind: "approvals", count: input.approvalsTotal };
  }
  const approval = oldestApproval(input.approvals);
  if (approval) return { kind: "approval", approval };
  if (input.tasksTotal > input.tasks.length) {
    return { kind: "tasks", count: input.tasksTotal };
  }
  const task = overdueTask(input.tasks, input.now);
  if (task) return { kind: "overdue", task };
  if (input.draftsTotal > 0) return { kind: "drafts", count: input.draftsTotal };
  if (input.dueTotal > 0) return { kind: "recall", count: input.dueTotal };
  return { kind: "empty" };
}

export function taskDueLabel(due: string, column: TaskSummary["column"], now: Date): string {
  const today = localDay(now);
  if (column !== "done" && due < today) return `Overdue · ${formatDue(due)}`;
  if (due === today) return "Due today";
  return `Due ${formatDue(due)}`;
}

export function recallDueLabel(item: Pick<RecallItem, "due_on">, today: string): string {
  return item.due_on < today ? `Due ${formatDue(item.due_on)}` : "Due today";
}

export function recallRepsLabel(reps: number): string {
  if (reps === 0) return "Never reviewed";
  return `${reps} ${reps === 1 ? "review" : "reviews"} done`;
}

export function weekStats(counts: WeekCountsOutput): Array<{ label: string; value: number }> {
  return [
    { label: "Notes accepted", value: counts.notes_accepted },
    { label: "Reviews finished", value: counts.reviews_finished },
  ];
}

export type GoalRow = {
  key: keyof WeekGoals;
  label: string;
  value: string;
  detail: string | null;
  percent: number | null;
  met: boolean;
};

function countGoal(key: keyof WeekGoals, label: string, goal: WeekCountGoal): GoalRow {
  const met = goal.value >= goal.target;
  return {
    key,
    label,
    value: `${goal.value} / ${goal.target}`,
    detail: null,
    percent: Math.min(100, Math.round((goal.value / goal.target) * 100)),
    met,
  };
}

function ratioGoal(key: keyof WeekGoals, label: string, goal: WeekRatioGoal): GoalRow {
  if (goal.value === null || goal.total === 0) {
    return { key, label, value: "unknown", detail: null, percent: null, met: false };
  }
  const exact = (goal.value / goal.total) * 100;
  const percent = Math.min(100, Math.floor(exact));
  return {
    key,
    label,
    value: `${percent}% / ${goal.target_percent}%`,
    detail: `${goal.value} of ${goal.total}`,
    percent,
    met: goal.value * 100 >= goal.target_percent * goal.total,
  };
}

export function goalRows(goals: WeekGoals): GoalRow[] {
  return [
    countGoal("links_kept", "Links kept", goals.links_kept),
    ratioGoal("captures_accepted", "Captures accepted", goals.captures_accepted),
    ratioGoal("tasks_linked", "Tasks linked to a note", goals.tasks_linked),
    ratioGoal("notes_by_agents", "Notes written by agents", goals.notes_by_agents),
    countGoal("weekly_digest", "Weekly digest", goals.weekly_digest),
  ];
}

export type StripCell = { key: keyof WeekStripDay; label: string; value: string };

function digestSlotLabel(slot: string | null): string {
  if (slot === null) return "unknown";
  const time = slot.slice(11, 16);
  return /^\d{2}:\d{2}$/.test(time) ? time : slot;
}

export function stripDayCells(day: WeekStripDay): StripCell[] {
  const count = (value: number | null) => (value === null ? "unknown" : String(value));
  return [
    { key: "links_kept", label: "Links kept", value: count(day.links_kept) },
    { key: "recalls", label: "Recalls", value: count(day.recalls) },
    { key: "tasks_done", label: "Tasks done", value: count(day.tasks_done) },
    { key: "drafts_waiting", label: "Drafts waiting", value: count(day.drafts_waiting) },
    { key: "overdue_tasks", label: "Overdue tasks", value: count(day.overdue_tasks) },
    { key: "digest_slot", label: "Digest", value: digestSlotLabel(day.digest_slot) },
  ];
}
