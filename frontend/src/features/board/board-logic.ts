import type { Column, Priority, TaskSummary } from "../../api/actions";

// Pure board rules: grouping, the keyboard targets of Alt+arrows, optimistic moves, due dates and
// the list view's filter and sort. Nothing here touches the DOM or the network.

export const COLUMNS: ReadonlyArray<{ key: Column; label: string }> = [
  { key: "inbox", label: "Inbox" },
  { key: "todo", label: "To do" },
  { key: "doing", label: "Doing" },
  { key: "review", label: "Review" },
  { key: "done", label: "Done" },
  { key: "blocked", label: "Blocked" },
];

export const PRIORITIES: ReadonlyArray<{ key: Priority; label: string }> = [
  { key: "must", label: "Must" },
  { key: "should", label: "Should" },
  { key: "could", label: "Could" },
];

export const columnLabel = (column: Column): string =>
  COLUMNS.find((c) => c.key === column)?.label ?? column;

export const priorityLabel = (priority: Priority): string =>
  PRIORITIES.find((p) => p.key === priority)?.label ?? priority;

/** Cards per column, in the order the list holds them (the server sends board order). */
export function groupByColumn(tasks: readonly TaskSummary[]): Record<Column, TaskSummary[]> {
  const groups: Record<Column, TaskSummary[]> = {
    inbox: [],
    todo: [],
    doing: [],
    review: [],
    done: [],
    blocked: [],
  };
  for (const task of tasks) groups[task.column].push(task);
  return groups;
}

/** Where a keyboard or drag move puts a card, and what a screen reader hears about it. */
export type MovePlan = {
  id: string;
  column: Column;
  /** The card to insert before; null puts the card last in the column. */
  beforeId: string | null;
  announce: string;
};

export type Refusal = { refused: string };

const taskName = (task: TaskSummary) => task.ref;

/** Alt+Left / Alt+Right: the card goes to the end of the neighbouring column. */
export function planColumnMove(
  tasks: readonly TaskSummary[],
  id: string,
  direction: -1 | 1,
): MovePlan | Refusal {
  const task = tasks.find((t) => t.id === id);
  if (!task) return { refused: "That task is no longer on the board." };
  const at = COLUMNS.findIndex((c) => c.key === task.column);
  const target = COLUMNS[at + direction];
  if (!target) {
    const edge = direction < 0 ? "first" : "last";
    return {
      refused: `${taskName(task)} is already in the ${edge} column, ${columnLabel(task.column)}.`,
    };
  }
  const size = groupByColumn(tasks)[target.key].length + 1;
  return {
    id,
    column: target.key,
    beforeId: null,
    announce: `${taskName(task)} moved to ${target.label}, position ${size} of ${size}.`,
  };
}

/** Alt+Up / Alt+Down: the card swaps places with its neighbour inside its column. */
export function planReorder(
  tasks: readonly TaskSummary[],
  id: string,
  direction: -1 | 1,
): MovePlan | Refusal {
  const task = tasks.find((t) => t.id === id);
  if (!task) return { refused: "That task is no longer on the board." };
  const siblings = groupByColumn(tasks)[task.column];
  const index = siblings.findIndex((t) => t.id === id);
  const target = index + direction;
  if (target < 0 || target >= siblings.length) {
    const edge = direction < 0 ? "first" : "last";
    return { refused: `${taskName(task)} is already ${edge} in ${columnLabel(task.column)}.` };
  }
  // Moving up goes before the card above; moving down goes before the card two places down.
  const beforeId =
    direction < 0 ? (siblings[target]?.id ?? null) : (siblings[target + 1]?.id ?? null);
  return {
    id,
    column: task.column,
    beforeId,
    announce: `${taskName(task)} moved ${direction < 0 ? "up" : "down"} in ${columnLabel(task.column)}, position ${target + 1} of ${siblings.length}.`,
  };
}

export function isRefusal(plan: MovePlan | Refusal): plan is Refusal {
  return "refused" in plan;
}

/** Spoken after a drop with the pointer, built from the plan the drop produced. */
export function announceDrop(task: TaskSummary, column: Column, position: number, size: number) {
  return `${taskName(task)} dropped in ${columnLabel(column)}, position ${position} of ${size}.`;
}

/** The task list as it will look once a move succeeds (shown at once; the server then confirms). */
export function applyMove(
  tasks: readonly TaskSummary[],
  id: string,
  column: Column,
  beforeId: string | null,
): TaskSummary[] {
  const moving = tasks.find((t) => t.id === id);
  if (!moving) return [...tasks];
  const rest = tasks.filter((t) => t.id !== id);
  const moved: TaskSummary = { ...moving, column };
  const at = beforeId ? rest.findIndex((t) => t.id === beforeId && t.column === column) : -1;
  if (at >= 0) return [...rest.slice(0, at), moved, ...rest.slice(at)];
  // Last in the column: right after the column's final card, or after everything before it.
  const rank = COLUMNS.findIndex((c) => c.key === column);
  let insertAt = 0;
  rest.forEach((t, i) => {
    if (COLUMNS.findIndex((c) => c.key === t.column) <= rank) insertAt = i + 1;
  });
  return [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)];
}

/** The id of the first card whose middle lies below `y`, or null when the drop is after them all. */
export function insertionBeforeId(
  cards: ReadonlyArray<{ id: string; top: number; height: number }>,
  y: number,
): string | null {
  for (const card of cards) if (y < card.top + card.height / 2) return card.id;
  return null;
}

/** A local calendar day as `YYYY-MM-DD`, the format the API uses for due dates. */
export function localDay(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export type DueState = "none" | "overdue" | "today" | "later";

/** Overdue means the day has passed and the work is not done. Compared on local calendar days. */
export function dueState(due: string | null, column: Column, now: Date): DueState {
  if (!due) return "none";
  if (column === "done") return "later";
  const today = localDay(now);
  if (due < today) return "overdue";
  return due === today ? "today" : "later";
}

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** "Thu 3 Dec" for `2026-12-03`; the date is read as a calendar day, never shifted by timezone. */
export function formatDue(due: string): string {
  const [y, m, d] = due.split("-").map(Number);
  if (!y || !m || !d) return due;
  return DAY.format(new Date(y, m - 1, d)).replace(",", "");
}

export function checklistLabel(task: Pick<TaskSummary, "checklist_done" | "checklist_total">) {
  return `${task.checklist_done}/${task.checklist_total} done`;
}

export type ListSort = "board" | "ref" | "title" | "priority" | "due" | "column";
export type ListFilter = { column: Column | "all"; priority: Priority | "all"; text: string };

const PRIORITY_RANK: Record<Priority, number> = { must: 0, should: 1, could: 2 };
const COLUMN_RANK = Object.fromEntries(COLUMNS.map((c, i) => [c.key, i])) as Record<Column, number>;

const plain = (text: string) =>
  text.replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Filter and sort for the List view. "board" keeps the server's order; others are stable. */
export function filterAndSort(
  tasks: readonly TaskSummary[],
  filter: ListFilter,
  sort: ListSort,
  direction: "asc" | "desc",
): TaskSummary[] {
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  const kept = tasks.filter((t) => {
    if (filter.column !== "all" && t.column !== filter.column) return false;
    if (filter.priority !== "all" && t.priority !== filter.priority) return false;
    const haystack = plain(`${t.ref} ${t.title} ${t.owner}`);
    return words.every((w) => haystack.includes(w));
  });
  if (sort === "board") return kept;
  const sign = direction === "asc" ? 1 : -1;
  const compare = (a: TaskSummary, b: TaskSummary): number => {
    switch (sort) {
      case "ref":
        return a.ref.localeCompare(b.ref);
      case "title":
        return plain(a.title).localeCompare(plain(b.title));
      case "priority":
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      case "column":
        return COLUMN_RANK[a.column] - COLUMN_RANK[b.column];
      case "due": {
        // Tasks without a date always sort last, whichever way the column is sorted.
        if (!a.due || !b.due) return a.due ? -sign : b.due ? sign : 0;
        return a.due.localeCompare(b.due);
      }
      default:
        return 0;
    }
  };
  return [...kept].sort((a, b) => sign * compare(a, b));
}
