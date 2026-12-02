import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { api, type TaskDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime, shortenIds, shortId } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { useNotes } from "../library/queries";
import { refreshBoard } from "./queries";

/** Run one edit on a task, then refresh the board; a refusal is told in a toast. */
function useTaskEdit<V>(run: (value: V) => Promise<unknown>) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: run,
    onSuccess: () => refreshBoard(client),
    onError: (e) => toast(toApiError(e).message),
  });
}

/** Who wrote a comment or history line: `user`, or an agent's name. */
export function authorName(author: string): string {
  if (author === "user") return "You";
  return author.startsWith("agent:") ? `@${shortenIds(author.slice(6))}` : shortenIds(author);
}

function ChecklistRow({ task, item }: { task: TaskDetail; item: TaskDetail["checklist"][number] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  // The tick shows at once; the server then confirms (and a refusal puts it back).
  const [shown, setShown] = useState<boolean | null>(null);
  const toggle = useTaskEdit((done: boolean) => api.toggleChecklistItem(task.id, item.id, done));
  const edit = useTaskEdit((value: string) => api.editChecklistItem(task.id, item.id, value));
  const remove = useTaskEdit(() => api.removeChecklistItem(task.id, item.id));

  if (editing) {
    return (
      <li className="check-row">
        <label className="sr" htmlFor={`ck-edit-${item.id}`}>
          Reword checklist item
        </label>
        <input
          id={`ck-edit-${item.id}`}
          className="input"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setText(item.text);
              setEditing(false);
            }
          }}
        />
        <button
          className="btn sm"
          type="button"
          disabled={!text.trim() || edit.isPending}
          onClick={() => edit.mutate(text.trim(), { onSuccess: () => setEditing(false) })}
        >
          Save
        </button>
        <button
          className="btn ghost sm"
          type="button"
          onClick={() => {
            setText(item.text);
            setEditing(false);
          }}
        >
          Cancel
        </button>
      </li>
    );
  }
  return (
    <li className="check-row">
      <input
        type="checkbox"
        id={`ck-${item.id}`}
        checked={shown ?? item.done}
        onChange={(e) => {
          setShown(e.target.checked);
          toggle.mutate(e.target.checked, { onSettled: () => setShown(null) });
        }}
      />
      <label htmlFor={`ck-${item.id}`} className={(shown ?? item.done) ? "done" : undefined}>
        {item.text}
      </label>
      <span className="row-acts">
        <button
          className="btn ghost sm"
          type="button"
          aria-label={`Edit "${item.text}"`}
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        <button
          className="btn ghost sm danger-txt"
          type="button"
          aria-label={`Remove "${item.text}"`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(undefined)}
        >
          Remove
        </button>
      </span>
    </li>
  );
}

export function Checklist({ task }: { task: TaskDetail }) {
  const [text, setText] = useState("");
  const add = useTaskEdit((value: string) => api.addChecklistItem(task.id, value));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    add.mutate(text.trim(), { onSuccess: () => setText("") });
  }
  return (
    <section aria-labelledby="sec-checklist">
      <h3 id="sec-checklist">
        Checklist{" "}
        {task.checklist_total > 0 && (
          <span className="muted sm">
            {task.checklist_done}/{task.checklist_total}
          </span>
        )}
      </h3>
      {task.checklist.length > 0 ? (
        <ul className="checks">
          {task.checklist.map((item) => (
            <ChecklistRow key={item.id} task={task} item={item} />
          ))}
        </ul>
      ) : (
        <p className="muted">No checklist yet.</p>
      )}
      <form className="inline-form" onSubmit={submit}>
        <label className="sr" htmlFor="ck-new">
          New checklist item
        </label>
        <input
          id="ck-new"
          className="input"
          placeholder="Add an item"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn sm" type="submit" disabled={!text.trim() || add.isPending}>
          Add item
        </button>
      </form>
    </section>
  );
}

export function LinkedNotes({ task }: { task: TaskDetail }) {
  const [pick, setPick] = useState("");
  const notes = useNotes({ sort: "title", direction: "asc", limit: 200 });
  const link = useTaskEdit((noteId: string) => api.linkNote(task.id, noteId));
  const unlink = useTaskEdit((noteId: string) => api.unlinkNote(task.id, noteId));
  const linked = new Set(task.notes.map((n) => n.id));
  const choices = (notes.data?.notes ?? []).filter((n) => !linked.has(n.id));
  return (
    <section aria-labelledby="sec-notes">
      <h3 id="sec-notes">Why this task exists</h3>
      {task.notes.length > 0 ? (
        <ul className="linked-notes">
          {task.notes.map((note) => (
            <li key={note.id}>
              {note.trashed ? (
                <span>
                  {note.title} <span className="muted sm">(in Trash)</span>
                </span>
              ) : (
                <Link to="/library" search={{ note: note.id }} className="lnk">
                  <span className="idf">{shortId(note.id)}</span> {note.title}
                </Link>
              )}
              <button
                className="btn ghost sm"
                type="button"
                aria-label={`Unlink ${note.title}`}
                disabled={unlink.isPending}
                onClick={() => unlink.mutate(note.id)}
              >
                Unlink
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No linked notes. Link one so the task keeps its reason.</p>
      )}
      <div className="inline-form">
        <label className="sr" htmlFor="link-note">
          Note to link
        </label>
        <select
          id="link-note"
          className="input"
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">Choose a note to link</option>
          {choices.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <button
          className="btn sm"
          type="button"
          disabled={!pick || link.isPending}
          onClick={() => link.mutate(pick, { onSuccess: () => setPick("") })}
        >
          Link note
        </button>
      </div>
    </section>
  );
}

export function Comments({ task }: { task: TaskDetail }) {
  const [body, setBody] = useState("");
  const add = useTaskEdit((value: string) => api.addComment(task.id, value));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    add.mutate(body.trim(), { onSuccess: () => setBody("") });
  }
  return (
    <section aria-labelledby="sec-comments">
      <h3 id="sec-comments">Comments</h3>
      {task.comments.length > 0 ? (
        <ul className="comments">
          {task.comments.map((c) => (
            <li key={c.id} className="comment">
              <b>{authorName(c.author)}</b>{" "}
              <span className="muted sm">{formatDateTime(c.created)}</span>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No comments yet.</p>
      )}
      <form className="comment-form" onSubmit={submit}>
        <label htmlFor="comment-body">Add a comment</label>
        <textarea
          id="comment-body"
          className="input"
          rows={3}
          maxLength={5000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div>
          <button className="btn sm" type="submit" disabled={!body.trim() || add.isPending}>
            Comment
          </button>
        </div>
      </form>
    </section>
  );
}

export function TaskHistory({ task }: { task: TaskDetail }) {
  return (
    <section aria-labelledby="sec-history">
      <h3 id="sec-history">History</h3>
      <ol className="task-history">
        {[...task.history].reverse().map((entry) => (
          <li key={`${entry.at}-${entry.kind}-${entry.detail}`}>
            <span className="muted sm">{formatDateTime(entry.at)}</span>{" "}
            <b>{authorName(entry.actor)}</b> {entry.kind}
            {entry.detail ? <span className="muted"> · {entry.detail}</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
