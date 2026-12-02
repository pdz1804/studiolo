import { describe, expect, it } from "vitest";
import type { Column, TaskSummary } from "../../api/actions";
import { task } from "./board-fixtures";
import {
  applyMove,
  checklistLabel,
  dueState,
  filterAndSort,
  formatDue,
  groupByColumn,
  insertionBeforeId,
  isRefusal,
  localDay,
  planColumnMove,
  planReorder,
} from "./board-logic";

const ids = (tasks: TaskSummary[]) => tasks.map((t) => t.title);

describe("grouping", () => {
  it("keeps server order inside every column and always returns all six", () => {
    const a = task({ title: "a", column: "doing" });
    const b = task({ title: "b", column: "todo" });
    const c = task({ title: "c", column: "doing" });
    const groups = groupByColumn([a, b, c]);
    expect(ids(groups.doing)).toEqual(["a", "c"]);
    expect(Object.keys(groups)).toHaveLength(6);
    expect(groups.blocked).toEqual([]);
  });
});

describe("keyboard column moves (Alt + Left / Right)", () => {
  const a = task({ title: "a", column: "todo" });
  const b = task({ title: "b", column: "doing" });
  const c = task({ title: "c", column: "doing" });

  it("goes to the end of the next column and says where it landed", () => {
    const plan = planColumnMove([a, b, c], a.id, 1);
    expect(isRefusal(plan)).toBe(false);
    if (isRefusal(plan)) return;
    expect(plan).toMatchObject({ id: a.id, column: "doing", beforeId: null });
    expect(plan.announce).toBe(`${a.ref} moved to Doing, position 3 of 3.`);
  });

  it("goes to the previous column", () => {
    const plan = planColumnMove([a, b, c], b.id, -1);
    expect(isRefusal(plan) ? null : plan.column).toBe("todo");
  });

  it("refuses at the first and the last column, in words", () => {
    const first = task({ column: "inbox" });
    const last = task({ column: "blocked" });
    expect(planColumnMove([first], first.id, -1)).toEqual({
      refused: `${first.ref} is already in the first column, Inbox.`,
    });
    expect(planColumnMove([last], last.id, 1)).toEqual({
      refused: `${last.ref} is already in the last column, Blocked.`,
    });
  });

  it("refuses a task that is gone", () => {
    expect(isRefusal(planColumnMove([a], "missing", 1))).toBe(true);
  });
});

describe("keyboard reorder (Alt + Up / Down)", () => {
  const a = task({ title: "a", column: "doing" });
  const b = task({ title: "b", column: "doing" });
  const c = task({ title: "c", column: "doing" });
  const other = task({ title: "x", column: "todo" });
  const all = [other, a, b, c];

  it("up goes before the card above", () => {
    const plan = planReorder(all, c.id, -1);
    expect(isRefusal(plan) ? null : plan.beforeId).toBe(b.id);
    expect(isRefusal(plan) ? "" : plan.announce).toBe(
      `${c.ref} moved up in Doing, position 2 of 3.`,
    );
  });

  it("down goes before the card two places below, or last", () => {
    const first = planReorder(all, a.id, 1);
    expect(isRefusal(first) ? null : first.beforeId).toBe(c.id);
    const next = planReorder(all, b.id, 1);
    expect(isRefusal(next) ? "" : next).toMatchObject({ beforeId: null });
  });

  it("refuses at the edges", () => {
    expect(planReorder(all, a.id, -1)).toEqual({ refused: `${a.ref} is already first in Doing.` });
    expect(planReorder(all, c.id, 1)).toEqual({ refused: `${c.ref} is already last in Doing.` });
  });
});

describe("applyMove", () => {
  const a = task({ title: "a", column: "todo" });
  const b = task({ title: "b", column: "todo" });
  const c = task({ title: "c", column: "doing" });

  it("inserts before a card in the target column", () => {
    const next = applyMove([a, b, c], c.id, "todo", b.id);
    expect(groupByColumn(next).todo.map((t) => t.title)).toEqual(["a", "c", "b"]);
  });

  it("appends to the end of the column, also an empty one", () => {
    expect(
      groupByColumn(applyMove([a, b, c], a.id, "doing", null)).doing.map((t) => t.title),
    ).toEqual(["c", "a"]);
    expect(
      groupByColumn(applyMove([a, b, c], a.id, "done", null)).done.map((t) => t.title),
    ).toEqual(["a"]);
  });

  it("leaves the list alone for an unknown card and never mutates its input", () => {
    const original = [a, b, c];
    expect(applyMove(original, "missing", "done", null)).toEqual(original);
    applyMove(original, a.id, "done", null);
    expect(original.map((t) => t.column)).toEqual(["todo", "todo", "doing"]);
  });
});

describe("drop position", () => {
  const cards = [
    { id: "a", top: 0, height: 100 },
    { id: "b", top: 110, height: 100 },
  ];
  it("lands before the first card whose middle is below the pointer", () => {
    expect(insertionBeforeId(cards, 20)).toBe("a");
    expect(insertionBeforeId(cards, 80)).toBe("b");
    expect(insertionBeforeId(cards, 400)).toBeNull();
    expect(insertionBeforeId([], 10)).toBeNull();
  });
});

describe("due dates", () => {
  const now = new Date(2026, 11, 3, 23, 30); // 3 Dec 2026, late evening, local time

  it("compares local calendar days", () => {
    expect(localDay(now)).toBe("2026-12-03");
    expect(dueState("2026-12-02", "todo", now)).toBe("overdue");
    expect(dueState("2026-12-03", "todo", now)).toBe("today");
    expect(dueState("2026-12-04", "todo", now)).toBe("later");
    expect(dueState(null, "todo", now)).toBe("none");
  });

  it("never marks done work as overdue", () => {
    expect(dueState("2020-01-01", "done", now)).toBe("later");
    for (const column of ["inbox", "todo", "doing", "review", "blocked"] as Column[]) {
      expect(dueState("2020-01-01", column, now)).toBe("overdue");
    }
  });

  it("formats a calendar day without shifting it by timezone", () => {
    expect(formatDue("2026-12-03")).toBe("Thu 3 Dec");
    expect(formatDue("not-a-date")).toBe("not-a-date");
  });

  it("writes checklist progress", () => {
    expect(checklistLabel({ checklist_done: 2, checklist_total: 5 })).toBe("2/5 done");
  });
});

describe("list filter and sort", () => {
  const a = task({
    title: "Đọc bài",
    priority: "could",
    due: "2026-12-10",
    column: "todo",
    owner: "Phú",
  });
  const b = task({ title: "Write digest", priority: "must", due: null, column: "doing" });
  const c = task({ title: "Review notes", priority: "should", due: "2026-12-05", column: "doing" });
  const all = [a, b, c];
  const open = { column: "all", priority: "all", text: "" } as const;

  it("keeps board order unless a sort is chosen", () => {
    expect(ids(filterAndSort(all, open, "board", "asc"))).toEqual([a.title, b.title, c.title]);
  });

  it("filters by column, priority and accent-insensitive text", () => {
    expect(ids(filterAndSort(all, { ...open, column: "doing" }, "board", "asc"))).toEqual([
      b.title,
      c.title,
    ]);
    expect(ids(filterAndSort(all, { ...open, priority: "must" }, "board", "asc"))).toEqual([
      b.title,
    ]);
    expect(ids(filterAndSort(all, { ...open, text: "doc bai" }, "board", "asc"))).toEqual([
      a.title,
    ]);
    expect(ids(filterAndSort(all, { ...open, text: "phu" }, "board", "asc"))).toEqual([a.title]);
    expect(filterAndSort(all, { ...open, text: "nothing" }, "board", "asc")).toEqual([]);
  });

  it("sorts by priority and by due date with undated tasks last either way", () => {
    expect(ids(filterAndSort(all, open, "priority", "asc"))).toEqual([b.title, c.title, a.title]);
    expect(ids(filterAndSort(all, open, "priority", "desc"))).toEqual([a.title, c.title, b.title]);
    expect(ids(filterAndSort(all, open, "due", "asc"))).toEqual([c.title, a.title, b.title]);
    expect(ids(filterAndSort(all, open, "due", "desc"))).toEqual([a.title, c.title, b.title]);
  });

  it("sorts by title ignoring accents and by column in board order", () => {
    expect(ids(filterAndSort(all, open, "title", "asc"))).toEqual([a.title, c.title, b.title]);
    expect(ids(filterAndSort(all, open, "column", "asc"))).toEqual([a.title, b.title, c.title]);
  });
});
