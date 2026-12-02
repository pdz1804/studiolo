import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import type { Column, TaskDetail, TaskProposal } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { COLUMNS, columnLabel, dueState, formatDue, priorityLabel } from "./board-logic";
import type { BoardSearch } from "./board-search";
import { ProposalLine } from "./proposal-strip";
import { refreshBoard, useTask } from "./queries";
import { TaskEditor } from "./task-editor";
import { Checklist, Comments, LinkedNotes, TaskHistory } from "./task-sections";
import { useDeleteTask, useDuplicateTask, useMoveTask } from "./use-task-mutations";

type Props = {
  id: string;
  edit: boolean;
  proposals: TaskProposal[];
  onChange: (patch: Partial<BoardSearch>) => void | Promise<void>;
  /** Called after the panel closed, so focus can go back to where the owner was. */
  onClosed: (id: string) => void;
};

function TaskView({
  task,
  proposals,
  onChange,
  onClosed,
}: { task: TaskDetail } & Omit<Props, "id" | "edit">) {
  const remove = useDeleteTask();
  const move = useMoveTask();
  const duplicate = useDuplicateTask((copy) => void onChange({ task: copy, edit: true }));
  const due = dueState(task.due, task.column, new Date());
  const mine = proposals.filter((p) => p.task_id === task.id);

  async function close() {
    await onChange({ task: undefined, edit: undefined });
    onClosed(task.id);
  }

  return (
    <>
      <header className="panel-h">
        <div className="panel-kicker">
          <span className="idf">{task.ref}</span> · Task · {columnLabel(task.column)}
        </div>
        <h2 tabIndex={-1} data-panel-title>
          {task.title}
        </h2>
        <div className="actbar">
          <button className="btn sm" type="button" onClick={() => onChange({ edit: true })}>
            Edit
          </button>
          <button
            className="btn sm"
            type="button"
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate(task)}
          >
            Duplicate
          </button>
          <button
            className="btn ghost sm danger-txt"
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(task, { onSuccess: () => void close() })}
          >
            Delete
          </button>
        </div>
      </header>
      <div className="panel-body">
        {mine.length > 0 && (
          <fieldset className="prop">
            <legend className="sr">Agent proposal</legend>
            <ul>
              {mine.map((p) => (
                <ProposalLine key={p.approval_id} proposal={p} />
              ))}
            </ul>
          </fieldset>
        )}
        <dl className="fields" aria-label="Task fields">
          <dt>Column</dt>
          <dd>
            <label className="sr" htmlFor="panel-col">
              Move to column
            </label>
            <select
              id="panel-col"
              className="input inline-select"
              value={task.column}
              onChange={(e) =>
                move.mutate({
                  id: task.id,
                  column: e.target.value as Column,
                  beforeId: null,
                  announce: "",
                })
              }
            >
              {COLUMNS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </dd>
          <dt>Priority</dt>
          <dd>{priorityLabel(task.priority)}</dd>
          <dt>Due</dt>
          <dd className={due === "overdue" ? "late" : undefined}>
            {task.due
              ? `${formatDue(task.due)}${due === "overdue" ? " (overdue)" : ""}`
              : "No date"}
          </dd>
          <dt>Owner</dt>
          <dd>{task.owner || "Nobody yet"}</dd>
          <dt>Description</dt>
          <dd>
            {task.description.trim() ? (
              <Markdown source={task.description} />
            ) : (
              <span className="muted">No description</span>
            )}
          </dd>
          <dt>ID</dt>
          <dd>
            <span className="idf">{task.id}</span>
          </dd>
          <dt>Created</dt>
          <dd>{formatDateTime(task.created)}</dd>
          <dt>Updated</dt>
          <dd>{formatDateTime(task.updated)}</dd>
        </dl>
        <Checklist task={task} />
        <LinkedNotes task={task} />
        <Comments task={task} />
        <TaskHistory task={task} />
      </div>
    </>
  );
}

/** The task panel: every field, checklist, linked notes, comments and history. Esc closes it. */
export function TaskPanel({ id, edit, proposals, onChange, onClosed }: Props) {
  const client = useQueryClient();
  const query = useTask(id);
  const ref = useRef<HTMLElement>(null);
  const router = useRouter();

  // Closing may be held by the unsaved-changes prompt; only a panel that really closed hands
  // focus back to its card.
  const close = useCallback(async () => {
    await onChange({ task: undefined, edit: undefined });
    const still = (router.state.location.search as { task?: string }).task === id;
    if (!still) onClosed(id);
  }, [id, onChange, onClosed, router]);

  // Esc closes the panel (an editor with unsaved edits asks first). Ignore it while a dialog or a
  // text field that uses Esc itself has focus.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      void close();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  // Bring keyboard focus into the panel when a task opens.
  useEffect(() => {
    if (query.data && !edit) ref.current?.querySelector<HTMLElement>("[data-panel-title]")?.focus();
  }, [query.data?.id, edit, query.data]);

  const label = query.data ? `Task ${query.data.ref}` : "Task";
  return (
    <section className="panel" role="dialog" aria-label={label} ref={ref}>
      <button
        type="button"
        className="icon-btn panel-x"
        aria-label="Close panel"
        onClick={() => void close()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.6" fill="none" />
        </svg>
      </button>
      {query.isPending && <p className="muted">Loading task</p>}
      {query.isError && (
        <div className="empty" role="alert">
          <b>
            {toApiError(query.error).code === "not_found"
              ? "That task no longer exists."
              : "Could not open this task."}
          </b>
          <p>{toApiError(query.error).message}</p>
        </div>
      )}
      {query.data?.deleted_at && (
        <p className="muted">This task is in Trash. Restore it from Trash to work on it.</p>
      )}
      {query.data &&
        !query.data.deleted_at &&
        (edit ? (
          <TaskEditor
            key={query.data.id}
            task={query.data}
            onSaved={() => onChange({ edit: undefined })}
            onSavedAsNew={(copy) => onChange({ task: copy, edit: undefined })}
            onCancel={() => onChange({ edit: undefined })}
            onReload={() => refreshBoard(client)}
          />
        ) : (
          <TaskView
            task={query.data}
            proposals={proposals}
            onChange={onChange}
            onClosed={onClosed}
          />
        ))}
    </section>
  );
}
