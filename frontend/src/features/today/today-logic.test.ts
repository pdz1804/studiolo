import { describe, expect, it } from "vitest";
import { task } from "../board/board-fixtures";
import {
  approvalTarget,
  dueTasks,
  recallDueLabel,
  recallRepsLabel,
  taskDueLabel,
  weekStats,
} from "./today-logic";

const NOW = new Date(2026, 11, 22, 10, 0);

describe("approval destinations", () => {
  it("opens a board proposal on its task, or on the board when the task is new", () => {
    expect(
      approvalTarget({
        action: "board.tasks.move",
        input: { id: "00000000-0000-0000-0000-000000000001" },
      }),
    ).toEqual({ where: "board", taskId: "00000000-0000-0000-0000-000000000001" });
    expect(approvalTarget({ action: "board.tasks.create", input: { title: "x" } })).toEqual({
      where: "board",
    });
  });

  it("sends memory requests to Memory and keeps the rest inline", () => {
    expect(approvalTarget({ action: "memory.propose", input: { text: "x" } })).toEqual({
      where: "memory",
    });
    expect(approvalTarget({ action: "library.notes.update", input: {} })).toEqual({
      where: "inline",
    });
  });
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

describe("week counts", () => {
  it("names both numbers in the order the page shows them", () => {
    expect(weekStats({ notes_accepted: 10, reviews_finished: 5 })).toEqual([
      { label: "Notes accepted", value: 10 },
      { label: "Reviews finished", value: 5 },
    ]);
  });
});
