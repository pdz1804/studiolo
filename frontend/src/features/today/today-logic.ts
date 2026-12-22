import type { ApprovalRecord, RecallItem, TaskSummary, WeekCountsOutput } from "../../api/actions";
import { formatDue, localDay } from "../board/board-logic";

/** Where a waiting approval is decided. */
export type ApprovalTarget =
  { where: "board"; taskId?: string } | { where: "memory" } | { where: "inline" };

/** Board proposals open on their task (when one exists), memory requests on Memory, the rest inline. */
export function approvalTarget(approval: Pick<ApprovalRecord, "action" | "input">): ApprovalTarget {
  if (approval.action.startsWith("board.")) {
    const id = approval.input?.id;
    return typeof id === "string" && id !== ""
      ? { where: "board", taskId: id }
      : { where: "board" };
  }
  if (approval.action.startsWith("memory.")) return { where: "memory" };
  return { where: "inline" };
}

/** Open tasks due on or before today, earliest due first, keeping board order for the same day. */
export function dueTasks(tasks: readonly TaskSummary[], now: Date): TaskSummary[] {
  const today = localDay(now);
  return tasks
    .filter((t) => t.column !== "done" && t.due !== null && t.due <= today)
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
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
