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
  const percent = Math.min(100, Math.floor((goal.value * 100) / goal.total));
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

const STRIP_DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric" });

/** "Mon 21" for a `YYYY-MM-DD` local day; built from the parts so no time zone can shift it. */
export function stripDayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return STRIP_DAY.format(new Date(y, m - 1, d)).replace(",", "");
}

function digestSlotLabel(slot: string): string {
  const time = slot.slice(11, 16);
  return /^\d{2}:\d{2}$/.test(time) ? time : slot;
}

/**
 * The facts to show for one strip day. A recorded value always shows. A missing one reads
 * "unknown" only where a number is expected: activity counts up to today, and the two snapshot
 * counts for today. Everything else cannot exist (future days, past snapshots, no digest slot)
 * and is left out.
 */
export function stripDayCells(day: WeekStripDay, today: string): StripCell[] {
  const cells: StripCell[] = [];
  const count = (key: keyof WeekStripDay, label: string, value: number | null, due: boolean) => {
    if (value !== null) cells.push({ key, label, value: String(value) });
    else if (due) cells.push({ key, label, value: "unknown" });
  };
  const happened = day.date <= today;
  const current = day.date === today;
  count("links_kept", "Links kept", day.links_kept, happened);
  count("recalls", "Recalls", day.recalls, happened);
  count("tasks_done", "Tasks done", day.tasks_done, happened);
  count("drafts_waiting", "Drafts waiting", day.drafts_waiting, current);
  count("overdue_tasks", "Overdue tasks", day.overdue_tasks, current);
  if (day.digest_slot !== null) {
    cells.push({ key: "digest_slot", label: "Digest", value: digestSlotLabel(day.digest_slot) });
  }
  return cells;
}
