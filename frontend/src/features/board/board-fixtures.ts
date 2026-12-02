import type { TaskSummary } from "../../api/actions";

/** A task summary with unique ids and refs for tests. */
let counter = 0;
export function task(over: Partial<TaskSummary> = {}): TaskSummary {
  counter += 1;
  const n = String(counter).padStart(4, "0");
  return {
    id: `00000000-0000-0000-0000-00000000${String(counter).padStart(4, "0")}`,
    ref: `T-${n}`,
    title: `Task ${n}`,
    column: "todo",
    priority: "should",
    due: null,
    owner: "",
    order_key: `k${n}`,
    checklist_done: 0,
    checklist_total: 0,
    note_count: 0,
    comment_count: 0,
    version: 1,
    created: "2026-12-01T00:00:00.000Z",
    updated: "2026-12-01T00:00:00.000Z",
    deleted_at: null,
    ...over,
  };
}
