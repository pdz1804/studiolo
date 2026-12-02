import { useState } from "react";
import type { Column, Priority, TaskProposal, TaskSummary } from "../../api/actions";
import {
  COLUMNS,
  checklistLabel,
  columnLabel,
  dueState,
  filterAndSort,
  formatDue,
  type ListFilter,
  type ListSort,
  PRIORITIES,
  priorityLabel,
} from "./board-logic";
import { useDeleteTask } from "./use-task-mutations";

type Props = {
  tasks: TaskSummary[];
  proposals: Map<string, TaskProposal>;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
};

const HEADERS: ReadonlyArray<{ key: ListSort; label: string }> = [
  { key: "ref", label: "ID" },
  { key: "title", label: "Task" },
  { key: "column", label: "Column" },
  { key: "priority", label: "Priority" },
  { key: "due", label: "Due" },
];

function SortHeader({
  head,
  sort,
  direction,
  onSort,
}: {
  head: { key: ListSort; label: string };
  sort: ListSort;
  direction: "asc" | "desc";
  onSort: (key: ListSort) => void;
}) {
  const active = sort === head.key;
  return (
    <th
      scope="col"
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="sort-btn" onClick={() => onSort(head.key)}>
        {head.label}
        {active && <span aria-hidden="true">{direction === "asc" ? " ↑" : " ↓"}</span>}
      </button>
    </th>
  );
}

/** Every task as a table: filter, sort, and row actions that open the same panel as a card. */
export function TaskList({ tasks, proposals, onOpen, onEdit }: Props) {
  const remove = useDeleteTask();
  const [filter, setFilter] = useState<ListFilter>({ column: "all", priority: "all", text: "" });
  const [sort, setSort] = useState<ListSort>("board");
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const now = new Date();
  const rows = filterAndSort(tasks, filter, sort, direction);

  function changeSort(key: ListSort) {
    if (key === sort) setDirection((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDirection("asc");
    }
  }

  return (
    <div className="task-list">
      <search className="task-tools" aria-label="Filter tasks">
        <label className="sr" htmlFor="tl-q">
          Search tasks
        </label>
        <input
          id="tl-q"
          className="input"
          type="search"
          placeholder="Search tasks"
          value={filter.text}
          onChange={(e) => setFilter({ ...filter, text: e.target.value })}
        />
        <label className="sr" htmlFor="tl-col">
          Column
        </label>
        <select
          id="tl-col"
          className="input"
          value={filter.column}
          onChange={(e) => setFilter({ ...filter, column: e.target.value as Column | "all" })}
        >
          <option value="all">All columns</option>
          {COLUMNS.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <label className="sr" htmlFor="tl-pri">
          Priority
        </label>
        <select
          id="tl-pri"
          className="input"
          value={filter.priority}
          onChange={(e) => setFilter({ ...filter, priority: e.target.value as Priority | "all" })}
        >
          <option value="all">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
        <span className="muted sm" role="status">
          {rows.length} of {tasks.length} tasks
        </span>
      </search>
      <div className="table-wrap">
        <table className="table">
          <caption className="sr">All tasks</caption>
          <thead>
            <tr>
              {HEADERS.map((head) => (
                <SortHeader
                  key={head.key}
                  head={head}
                  sort={sort}
                  direction={direction}
                  onSort={changeSort}
                />
              ))}
              <th scope="col">Owner</th>
              <th scope="col">
                <span className="sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((task) => {
              const state = dueState(task.due, task.column, now);
              const proposal = proposals.get(task.id);
              return (
                <tr key={task.id} data-task-id={task.id}>
                  <td className="idf">{task.ref}</td>
                  <td>
                    <button type="button" className="lnk strong" onClick={() => onOpen(task.id)}>
                      {task.title}
                    </button>
                    {task.checklist_total > 0 && (
                      <span className="muted sm"> · {checklistLabel(task)}</span>
                    )}
                    {proposal && (
                      <span className="card-flag inline">Waiting for your approval</span>
                    )}
                  </td>
                  <td>{columnLabel(task.column)}</td>
                  <td>
                    <span className={`pri pri-${task.priority}`}>
                      {priorityLabel(task.priority)}
                    </span>
                  </td>
                  <td className={state === "overdue" ? "late" : undefined}>
                    {task.due
                      ? `${state === "overdue" ? "Overdue · " : ""}${formatDue(task.due)}`
                      : "—"}
                  </td>
                  <td>{task.owner || "—"}</td>
                  <td>
                    <span className="row-acts">
                      <button
                        className="btn ghost sm"
                        type="button"
                        aria-label={`View ${task.ref}`}
                        onClick={() => onOpen(task.id)}
                      >
                        View
                      </button>
                      <button
                        className="btn ghost sm"
                        type="button"
                        aria-label={`Edit ${task.ref}`}
                        onClick={() => onEdit(task.id)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn ghost sm danger-txt"
                        type="button"
                        aria-label={`Delete ${task.ref}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(task)}
                      >
                        Delete
                      </button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="muted empty-rows">
            {tasks.length === 0
              ? "No tasks yet. Add one from the Columns view."
              : "No task matches these filters."}
          </p>
        )}
      </div>
    </div>
  );
}
