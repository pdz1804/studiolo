import { useDraggable } from "@dnd-kit/core";
import type { KeyboardEvent } from "react";
import type { TaskProposal, TaskSummary } from "../../api/actions";
import { reveal } from "../approvals/visible-text";
import { checklistLabel, columnLabel, dueState, formatDue, priorityLabel } from "./board-logic";

type Props = {
  task: TaskSummary;
  selected: boolean;
  /** An agent's pending request about this card, if any. */
  proposal?: TaskProposal;
  now: Date;
  onOpen: (id: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, task: TaskSummary) => void;
};

/** The essentials of a card: ref, title, priority, due date, checklist, linked notes, owner. */
export function CardBody({ task, proposal, now }: Pick<Props, "task" | "proposal" | "now">) {
  const due = dueState(task.due, task.column, now);
  return (
    <>
      <div className="card-top">
        <span className="idf">{task.ref}</span>
        <span className={`pri pri-${task.priority}`}>{priorityLabel(task.priority)}</span>
      </div>
      <p className="card-title">{task.title}</p>
      <div className="card-meta">
        {task.due && (
          <span className={due === "overdue" ? "late" : undefined}>
            {due === "overdue" ? "Overdue · " : ""}
            {formatDue(task.due)}
          </span>
        )}
        {task.note_count > 0 && (
          <span>
            {task.note_count} note{task.note_count > 1 ? "s" : ""}
          </span>
        )}
        {task.checklist_total > 0 && <span>{checklistLabel(task)}</span>}
        {task.owner && <span className="owner">{task.owner}</span>}
      </div>
      {task.column === "blocked" && <div className="card-flag">Blocked</div>}
      {proposal && (
        <div className="card-flag">
          Agent wants to <bdi>{reveal(proposal.summary)}</bdi>. Waiting for your approval.
        </div>
      )}
    </>
  );
}

/** One draggable card. The title is the one real button; Alt+arrows move it from the keyboard. */
export function TaskCard({ task, selected, proposal, now, onOpen, onKeyDown }: Props) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.id,
    data: { column: task.column },
  });
  const notes = [
    dueState(task.due, task.column, now) === "overdue" ? ", overdue" : "",
    proposal ? ", waiting for your approval" : "",
  ].join("");
  const classes = ["card", isDragging ? "dragging" : "", proposal ? "waiting" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <li
      ref={setNodeRef}
      className={classes}
      data-task-id={task.id}
      data-column={task.column}
      {...listeners}
    >
      {/* The button's label already says all of this; hide the visual copy from screen readers. */}
      <div className="card-body" aria-hidden="true">
        <CardBody task={task} proposal={proposal} now={now} />
      </div>
      <button
        type="button"
        className="card-open"
        aria-current={selected}
        aria-label={`Open ${task.ref} ${task.title}, in ${columnLabel(task.column)}${notes}`}
        onClick={() => onOpen(task.id)}
        onKeyDown={(event) => onKeyDown(event, task)}
      />
    </li>
  );
}
