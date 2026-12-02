import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api, type Column, type Priority, type TaskDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { ConflictNotice, DiscardPrompt, useUnsavedGuard } from "../../ui/unsaved-guard";
import { COLUMNS, PRIORITIES } from "./board-logic";
import { refreshBoard } from "./queries";

type Props = {
  task: TaskDetail;
  onSaved: () => void;
  /** Open the copy the owner kept after a conflict. */
  onSavedAsNew: (id: string) => void;
  onCancel: () => void;
  /** Called after the owner chooses to drop their edits and load the newer version. */
  onReload: () => Promise<unknown>;
};

/** Edit every field of a task. Guarded by `expected_version`, with the same recovery as notes. */
export function TaskEditor({ task, onSaved, onSavedAsNew, onCancel, onReload }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const initial = useRef({
    title: task.title,
    description: task.description,
    column: task.column,
    priority: task.priority,
    due: task.due ?? "",
    owner: task.owner,
  }).current;
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [column, setColumn] = useState<Column>(initial.column);
  const [priority, setPriority] = useState<Priority>(initial.priority);
  const [due, setDue] = useState(initial.due);
  const [owner, setOwner] = useState(initial.owner);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  // The version the owner started from: a refetch while editing must not move the goalposts.
  const [baseVersion] = useState(task.version);
  const titleRef = useRef<HTMLInputElement>(null);

  const dirty =
    title !== initial.title ||
    description !== initial.description ||
    column !== initial.column ||
    priority !== initial.priority ||
    due !== initial.due ||
    owner !== initial.owner;
  const { blocker, allowLeaving } = useUnsavedGuard(dirty);
  useEffect(() => titleRef.current?.focus(), []);

  const fields = () => ({
    title: title.trim(),
    description,
    column,
    priority,
    due: due || null,
    owner: owner.trim(),
  });

  // Only what the owner changed is sent. Moves do not bump the version, so sending an untouched
  // column would silently undo a drag or an approved move made while this form was open.
  const changes = () => {
    const all = fields();
    return {
      ...(title !== initial.title && { title: all.title }),
      ...(description !== initial.description && { description: all.description }),
      ...(column !== initial.column && { column: all.column }),
      ...(priority !== initial.priority && { priority: all.priority }),
      ...(due !== initial.due && { due: all.due }),
      ...(owner !== initial.owner && { owner: all.owner }),
    };
  };

  const save = useMutation({
    mutationFn: () => api.updateTask({ id: task.id, expected_version: baseVersion, ...changes() }),
    onSuccess: async () => {
      allowLeaving();
      await refreshBoard(client);
      toast(`Saved ${task.ref}`);
      onSaved();
    },
    onError: (e) => {
      const problem = toApiError(e);
      if (problem.code === "conflict") {
        setConflict(true);
        setError(null);
      } else {
        setError(problem.message);
      }
    },
  });

  const saveAsNew = useMutation({
    mutationFn: () => api.createTask({ ...fields(), title: `${title.trim()} (my version)` }),
    onSuccess: async (created) => {
      allowLeaving();
      await refreshBoard(client);
      toast(`Your edits are saved as a new task, ${created.ref}`);
      onSavedAsNew(created.id);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("A task needs a title.");
      titleRef.current?.focus();
      return;
    }
    setError(null);
    setConflict(false);
    save.mutate();
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(`${title}\n\n${description}`);
      toast("Your text is copied");
    } catch {
      toast("Could not reach the clipboard. Select the text in the box and copy it by hand.");
    }
  }

  async function reload() {
    allowLeaving();
    await onReload();
    onCancel();
  }

  return (
    <form className="form" onSubmit={submit} aria-label={`Edit ${task.ref}`}>
      <h2 className="form-h">Edit {task.ref}</h2>
      <DiscardPrompt blocker={blocker} onDiscard={allowLeaving} />
      {conflict && (
        <ConflictNotice
          message="This task changed since you opened it (another tab, an agent, or an approval). Your edits are still here. Keep them before you reload."
          saveAsNewLabel="Save as a new task"
          savingAsNew={saveAsNew.isPending}
          onCopy={copyText}
          onSaveAsNew={() => saveAsNew.mutate()}
          onReload={reload}
        />
      )}
      <div className="field">
        <label htmlFor="t-title">Title</label>
        <input
          ref={titleRef}
          className="input"
          id="t-title"
          value={title}
          maxLength={300}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={error && !title.trim() ? true : undefined}
          required
        />
      </div>
      <div className="field">
        <label htmlFor="t-desc">Description, in Markdown</label>
        <textarea
          className="input"
          id="t-desc"
          rows={6}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="field two">
        <div>
          <label htmlFor="t-col">Column</label>
          <select
            className="input"
            id="t-col"
            value={column}
            onChange={(e) => setColumn(e.target.value as Column)}
          >
            {COLUMNS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="t-pri">Priority</label>
          <select
            className="input"
            id="t-pri"
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority)}
          >
            {PRIORITIES.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field two">
        <div>
          <label htmlFor="t-due">Due date</label>
          <input
            className="input"
            id="t-due"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="t-owner">Owner</label>
          <input
            className="input"
            id="t-owner"
            value={owner}
            maxLength={120}
            placeholder="You, or an agent"
            onChange={(e) => setOwner(e.target.value)}
          />
        </div>
      </div>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving" : "Save task"}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
