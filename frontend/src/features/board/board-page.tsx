import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Column, TaskProposal } from "../../api/actions";
import { toApiError } from "../../api/client";
import { dueState } from "./board-logic";
import type { BoardSearch } from "./board-search";
import "./board.css";
import { focusCard, Kanban } from "./kanban";
import { ProposalStrip } from "./proposal-strip";
import { useProposals, useTasks } from "./queries";
import { TaskList } from "./task-list";
import { TaskPanel } from "./task-panel";

/** True while the keypress belongs to a field or a dialog, so `n` must not steal it. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    document.querySelector("dialog[open]") !== null
  );
}

export function BoardPage() {
  const search = useSearch({ from: "/board" });
  const navigate = useNavigate({ from: "/board" });
  const tasks = useTasks();
  const proposalsQuery = useProposals();
  const [adding, setAdding] = useState<Column | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const announce = useCallback((message: string) => {
    // Clear first so a repeated identical message is announced again.
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(message));
  }, []);

  const change = useCallback(
    (patch: Partial<BoardSearch>) =>
      navigate({ search: (prev) => ({ ...prev, ...patch }), replace: "view" in patch }),
    [navigate],
  );

  const liveProposals: TaskProposal[] = proposalsQuery.data?.proposals ?? [];
  const [heldProposals, setHeldProposals] = useState<TaskProposal[] | null>(null);
  const proposals = heldProposals ?? liveProposals;
  const holdProposals = useCallback(
    (dragging: boolean) => setHeldProposals(dragging ? liveProposals : null),
    [liveProposals],
  );
  const byTask = useMemo(() => {
    const map = new Map<string, TaskProposal>();
    for (const p of proposals) if (p.task_id && !map.has(p.task_id)) map.set(p.task_id, p);
    return map;
  }, [proposals]);

  // Arriving with `add` (palette: New task) opens the Inbox quick-add, then drops the flag.
  useEffect(() => {
    if (!search.add) return;
    setAdding("inbox");
    void change({ add: undefined });
  }, [search.add, change]);

  // `n` starts a new task in the Inbox, from anywhere on the board.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "n" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (typing(event.target)) return;
      event.preventDefault();
      if (search.view === "list") void change({ view: undefined });
      setAdding("inbox");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [search.view, change]);

  const list = tasks.data?.tasks ?? [];
  const now = new Date();
  const overdue = list.filter((t) => dueState(t.due, t.column, now) === "overdue").length;
  const open = useCallback((id: string) => void change({ task: id, edit: undefined }), [change]);
  const afterClose = useCallback((id: string) => {
    // Put keyboard focus back on the card (or the list row) the owner came from.
    focusCard(id);
    document.querySelector<HTMLElement>(`tr[data-task-id="${CSS.escape(id)}"] .lnk`)?.focus();
  }, []);

  return (
    <div className="board">
      <div className="view-h">
        <h1 className="view-title" tabIndex={-1} data-board-heading>
          Board
        </h1>
        <span className="muted">
          {tasks.data ? `${list.length} tasks · ` : ""}
          {overdue > 0 && <span className="late">{overdue} overdue · </span>}
          {proposals.length > 0 ? (
            <span className="late">{proposals.length} waiting for you</span>
          ) : (
            "nothing waiting for you"
          )}
        </span>
        <div className="view-acts">
          <fieldset className="seg">
            <legend className="sr">Layout</legend>
            <button
              type="button"
              aria-pressed={search.view !== "list"}
              onClick={() => change({ view: undefined })}
            >
              Columns
            </button>
            <button
              type="button"
              aria-pressed={search.view === "list"}
              onClick={() => change({ view: "list" })}
            >
              List
            </button>
          </fieldset>
          <button
            className="btn primary"
            type="button"
            onClick={() => {
              if (search.view === "list") void change({ view: undefined });
              setAdding("inbox");
            }}
          >
            New task
          </button>
        </div>
      </div>
      <ProposalStrip proposals={proposals} onOpen={open} />
      <p className="muted sm hint">
        Click a card to see and edit everything. Drag it, or focus it and press Alt + ← → to change
        column and Alt + ↑ ↓ to reorder. Press n for a new task.
      </p>
      {tasks.data && tasks.data.total > list.length && (
        <p className="muted sm" role="status">
          Showing the first {list.length} of {tasks.data.total} tasks.
        </p>
      )}
      <div className="sr" role="status" aria-live="polite" data-board-announce>
        {announcement}
      </div>
      {tasks.isError && (
        <div className="empty" role="alert">
          <b>Could not load the board.</b>
          <p>{toApiError(tasks.error).message}</p>
          <button className="btn sm" type="button" onClick={() => void tasks.refetch()}>
            Try again
          </button>
        </div>
      )}
      {tasks.isPending && <p className="muted">Loading the board</p>}
      {tasks.data &&
        (search.view === "list" ? (
          <TaskList
            tasks={list}
            proposals={byTask}
            onOpen={open}
            onEdit={(id) => void change({ task: id, edit: true })}
          />
        ) : (
          <Kanban
            tasks={list}
            proposals={byTask}
            selectedId={search.task}
            adding={adding}
            onAdding={setAdding}
            onOpen={open}
            announce={announce}
            onDraggingChange={holdProposals}
          />
        ))}
      {search.task && (
        <TaskPanel
          key={search.task}
          id={search.task}
          edit={search.edit === true}
          proposals={proposals}
          onChange={change}
          onClosed={afterClose}
        />
      )}
    </div>
  );
}
