import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { Column, TaskProposal, TaskSummary } from "../../api/actions";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import {
  announceDrop,
  applyMove,
  COLUMNS,
  columnLabel,
  groupByColumn,
  insertionBeforeId,
  isRefusal,
  type MovePlan,
  planColumnMove,
  planReorder,
} from "./board-logic";
import { refreshBoard } from "./queries";
import { CardBody, TaskCard } from "./task-card";
import { useMoveTask } from "./use-task-mutations";

const DROP_PREFIX = "col:";

// The column under the pointer wins (drops are placed by pointer position); the dragged card's
// rectangle is only the fallback, e.g. when the pointer is just outside every column.
const byPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : rectIntersection(args);
};

/**
 * Focus a card's button once it shows in `column` (a move remounts the card, which drops focus).
 * With `onlyIfLost` it does nothing unless focus fell to the page, so a later refocus after the
 * server answers never steals focus from where the owner went meanwhile.
 */
export function focusCard(id: string, column?: Column, onlyIfLost = false): void {
  let frames = 0;
  const where = column ? `[data-column="${column}"]` : "";
  const step = () => {
    const target = document.querySelector<HTMLElement>(
      `[data-task-id="${CSS.escape(id)}"]${where} .card-open`,
    );
    if (target) {
      const active = document.activeElement;
      if (!onlyIfLost || !active || active === document.body) target.focus();
    } else if (++frames < 60) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function QuickAdd({ column, onClose }: { column: Column; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const label = columnLabel(column);
  useEffect(() => input.current?.focus(), []);

  const create = useMutation({
    mutationFn: (text: string) => api.createTask({ title: text, column }),
    onSuccess: async (task) => {
      setTitle("");
      setError(null);
      await refreshBoard(client);
      toast(`${task.ref} added to ${label}`);
      input.current?.focus();
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Write a title first.");
      input.current?.focus();
      return;
    }
    create.mutate(title.trim());
  }

  return (
    <form className="quick-add" onSubmit={submit} aria-label={`Add a task to ${label}`}>
      <label className="sr" htmlFor={`quick-${column}`}>
        New task in {label}
      </label>
      <input
        ref={input}
        id={`quick-${column}`}
        className="input"
        placeholder="Task title, then Enter"
        value={title}
        maxLength={300}
        aria-invalid={error ? true : undefined}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="row-acts">
        <button className="btn primary sm" type="submit" disabled={create.isPending}>
          Add
        </button>
        <button className="btn ghost sm" type="button" onClick={onClose}>
          Done
        </button>
      </div>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}

type ColumnProps = {
  column: Column;
  label: string;
  tasks: TaskSummary[];
  proposals: Map<string, TaskProposal>;
  selectedId: string | undefined;
  now: Date;
  adding: boolean;
  onAdd: (open: boolean) => void;
  onOpen: (id: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, task: TaskSummary) => void;
};

function BoardColumn(props: ColumnProps) {
  const { column, label, tasks, proposals, selectedId, now, adding, onAdd, onOpen, onKeyDown } =
    props;
  const { setNodeRef, isOver } = useDroppable({ id: `${DROP_PREFIX}${column}` });
  const headId = `col-head-${column}`;
  return (
    <section className={isOver ? "col drop" : "col"} aria-labelledby={headId} data-col={column}>
      <div className="col-h">
        <h2 id={headId} className="col-name">
          {label}
        </h2>
        <span className="n">
          {tasks.length}
          <span className="sr"> tasks</span>
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Add a task to ${label}`}
          aria-expanded={adding}
          onClick={() => onAdd(!adding)}
        >
          +
        </button>
      </div>
      {adding && <QuickAdd column={column} onClose={() => onAdd(false)} />}
      <ul className="col-body" ref={setNodeRef} aria-label={`${label} cards`}>
        {tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            selected={selectedId === task.id}
            proposal={proposals.get(task.id)}
            now={now}
            onOpen={onOpen}
            onKeyDown={onKeyDown}
          />
        ))}
        {tasks.length === 0 && !adding && (
          <li className="col-empty">Nothing here. Press + to add a task.</li>
        )}
      </ul>
    </section>
  );
}

type KanbanProps = {
  tasks: TaskSummary[];
  proposals: Map<string, TaskProposal>;
  selectedId: string | undefined;
  adding: Column | null;
  onAdding: (column: Column | null) => void;
  onOpen: (id: string) => void;
  /** Spoken through the page's live region. */
  announce: (message: string) => void;
  /** Lets the page hold anything above the board still while a card is dragged. */
  onDraggingChange?: (dragging: boolean) => void;
};

/** Six columns with drag and drop; every drag has an Alt+arrow keyboard twin. */
export function Kanban({
  tasks,
  proposals,
  selectedId,
  adding,
  onAdding,
  onOpen,
  announce,
  onDraggingChange,
}: KanbanProps) {
  const move = useMoveTask();
  const [dragging, setDragging] = useState<TaskSummary | null>(null);
  // While a card is held the board stands still: refreshes caused by other writes wait until the
  // drop, so the column under the pointer cannot move away.
  const [frozen, setFrozen] = useState<TaskSummary[] | null>(null);
  const now = new Date();
  const groups = groupByColumn(frozen ?? tasks);
  // A small distance (mouse) or a short press (touch) starts a drag, so a plain click or a swipe
  // still opens a card or scrolls the columns.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  function run(plan: MovePlan) {
    announce(plan.announce);
    move.mutate(plan, { onSettled: () => focusCard(plan.id, plan.column, true) });
    focusCard(plan.id, plan.column);
  }

  function onCardKey(event: KeyboardEvent<HTMLButtonElement>, task: TaskSummary) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const plan =
      event.key === "ArrowLeft"
        ? planColumnMove(tasks, task.id, -1)
        : event.key === "ArrowRight"
          ? planColumnMove(tasks, task.id, 1)
          : event.key === "ArrowUp"
            ? planReorder(tasks, task.id, -1)
            : event.key === "ArrowDown"
              ? planReorder(tasks, task.id, 1)
              : null;
    if (!plan) return;
    event.preventDefault(); // Alt+Left is "Back" in the browser
    if (isRefusal(plan)) announce(plan.refused);
    else run(plan);
  }

  function onDragEnd(event: DragEndEvent) {
    setDragging(null);
    setFrozen(null);
    onDraggingChange?.(false);
    const over = String(event.over?.id ?? "");
    if (!over.startsWith(DROP_PREFIX)) return;
    const column = over.slice(DROP_PREFIX.length) as Column;
    const id = String(event.active.id);
    const task = (frozen ?? tasks).find((t) => t.id === id);
    // The dragged card's own box already includes any autoscroll, unlike the pointer delta.
    const box = event.active.rect.current.translated;
    if (!task || !box) return;
    const y = box.top + box.height / 2;
    const cards = [
      ...document.querySelectorAll<HTMLElement>(`[data-col="${column}"] [data-task-id]`),
    ]
      .filter((el) => el.dataset.taskId !== id)
      .map((el) => {
        const box = el.getBoundingClientRect();
        return { id: String(el.dataset.taskId), top: box.top, height: box.height };
      });
    const beforeId = insertionBeforeId(cards, y);
    const after = applyMove(frozen ?? tasks, id, column, beforeId);
    const size = after.filter((t) => t.column === column).length;
    const position = after.filter((t) => t.column === column).findIndex((t) => t.id === id) + 1;
    run({ id, column, beforeId, announce: announceDrop(task, column, position, size) });
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={byPointer}
      accessibility={{
        screenReaderInstructions: {
          draggable: "Use Alt with the arrow keys to move this card.",
        },
        // The board announces the drop itself, with the position. These replace the library's
        // defaults, which read out raw ids ("Draggable item 1f3a… was dropped over col:review").
        announcements: {
          onDragStart: ({ active }) =>
            `Picked up ${tasks.find((t) => t.id === active.id)?.ref ?? "the card"}.`,
          onDragOver: () => undefined,
          onDragEnd: () => undefined,
          onDragCancel: () => "Move cancelled.",
        },
      }}
      onDragStart={(event) => {
        setFrozen(tasks);
        setDragging(tasks.find((t) => t.id === String(event.active.id)) ?? null);
        onDraggingChange?.(true);
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(null);
        setFrozen(null);
        onDraggingChange?.(false);
      }}
    >
      <div className="cols" id="cols">
        {COLUMNS.map((c) => (
          <BoardColumn
            key={c.key}
            column={c.key}
            label={c.label}
            tasks={groups[c.key]}
            proposals={proposals}
            selectedId={selectedId}
            now={now}
            adding={adding === c.key}
            onAdd={(open) => onAdding(open ? c.key : null)}
            onOpen={onOpen}
            onKeyDown={onCardKey}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="card overlay">
            <CardBody task={dragging} proposal={proposals.get(dragging.id)} now={now} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
