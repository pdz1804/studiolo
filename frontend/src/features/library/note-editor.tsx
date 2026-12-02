import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api, type NoteDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { parseTags, shortId } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { refreshLibrary, useCollections } from "./queries";

type Props = {
  /** Undefined while writing a new note. */
  note?: NoteDetail;
  defaultCollection?: string;
  onSaved: (id: string) => void;
  /** Open another note after the owner kept their text as a new note. */
  onSavedAsNew: (id: string) => void;
  onCancel: () => void;
  /** Called after the owner chooses to drop their draft and load the newer version. */
  onReload: () => Promise<unknown>;
};

/** Edit an existing note (guarded by expected_hash) or write a new one. */
export function NoteEditor({
  note,
  defaultCollection,
  onSaved,
  onSavedAsNew,
  onCancel,
  onReload,
}: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const collections = useCollections();
  const initial = useRef({
    title: note?.title ?? "",
    collection: note?.collection_id ?? defaultCollection ?? "",
    tags: (note?.tags ?? []).join(", "),
    body: note?.body ?? "",
  }).current;
  const [title, setTitle] = useState(initial.title);
  const [collectionId, setCollectionId] = useState(initial.collection);
  const [tags, setTags] = useState(initial.tags);
  const [body, setBody] = useState(initial.body);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  // The version the owner started from: a refetch while editing must not move the goalposts,
  // or a change made elsewhere would be overwritten instead of reported as a conflict.
  const [baseHash] = useState(note?.content_hash);
  const titleRef = useRef<HTMLInputElement>(null);

  const dirty =
    title !== initial.title ||
    collectionId !== initial.collection ||
    tags !== initial.tags ||
    body !== initial.body;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // Set when the owner chose to leave (saved, discarded, reloaded): later renders must not re-arm the guard.
  const leavingRef = useRef(false);
  const unsaved = useCallback(() => dirtyRef.current && !leavingRef.current, []);

  // Any way out (list, rail, palette, tabs, route change, Cancel) asks first while there are
  // unsaved changes; closing or reloading the browser tab gets the native prompt.
  const blocker = useBlocker({
    shouldBlockFn: unsaved,
    withResolver: true,
  });

  // Closing or reloading the browser tab is not a router navigation, so it needs its own prompt.
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!unsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  useEffect(() => titleRef.current?.focus(), []);

  const fields = () => ({
    title: title.trim(),
    body,
    tags: parseTags(tags),
    collection_id: collectionId || null,
  });

  const save = useMutation({
    mutationFn: () =>
      note
        ? api.updateNote({ id: note.id, expected_hash: baseHash ?? note.content_hash, ...fields() })
        : api.createNote(fields()),
    onSuccess: async (saved) => {
      leavingRef.current = true;
      await refreshLibrary(client);
      toast(note ? `Saved ${shortId(saved.id)}` : `Created ${shortId(saved.id)}`);
      onSaved(saved.id);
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
    mutationFn: () => api.createNote({ ...fields(), title: `${title.trim()} (my version)` }),
    onSuccess: async (created) => {
      leavingRef.current = true;
      await refreshLibrary(client);
      toast(`Your text is saved as a new note, ${shortId(created.id)}`);
      onSavedAsNew(created.id);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("A note needs a title.");
      titleRef.current?.focus();
      return;
    }
    setError(null);
    setConflict(false);
    save.mutate();
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(`${title}\n\n${body}`);
      toast("Your text is copied");
    } catch {
      toast("Could not reach the clipboard. Select the text in the box and copy it by hand.");
    }
  }

  async function reload() {
    leavingRef.current = true;
    await onReload();
    onCancel();
  }

  return (
    <form
      className="form"
      onSubmit={submit}
      aria-label={note ? `Edit ${shortId(note.id)}` : "New note"}
    >
      <h2 className="form-h">{note ? `Edit ${shortId(note.id)}` : "New note"}</h2>
      {blocker.status === "blocked" && (
        <div className="confirm" role="alertdialog" aria-label="Discard changes?">
          <span>
            <b>Discard changes?</b> You have edits that are not saved.
          </span>
          <button
            className="btn danger sm"
            type="button"
            onClick={() => {
              leavingRef.current = true;
              blocker.proceed();
            }}
          >
            Discard changes
          </button>
          <button className="btn sm" type="button" onClick={() => blocker.reset()}>
            Keep editing
          </button>
        </div>
      )}
      {conflict && (
        <div className="confirm" role="alert">
          <span>
            This note changed since you opened it (another tab, an agent, or the file on disk). Your
            text is still here. Keep it before you reload.
          </span>
          <button className="btn sm" type="button" onClick={copyText}>
            Copy my text
          </button>
          <button
            className="btn sm"
            type="button"
            disabled={saveAsNew.isPending}
            onClick={() => saveAsNew.mutate()}
          >
            Save as a new note
          </button>
          <button className="btn sm" type="button" onClick={reload}>
            Reload latest
          </button>
        </div>
      )}
      <div className="field">
        <label htmlFor="f-title">Title</label>
        <input
          ref={titleRef}
          className="input"
          id="f-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={error && !title.trim() ? true : undefined}
          required
        />
      </div>
      <div className="field two">
        <div>
          <label htmlFor="f-col">Collection</label>
          <select
            className="input"
            id="f-col"
            value={collectionId}
            onChange={(e) => setCollectionId(e.target.value)}
          >
            <option value="">Unfiled</option>
            {(collections.data?.collections ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-tags">Tags, comma separated</label>
          <input
            className="input"
            id="f-tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="f-body">Note, in Markdown</label>
        <textarea
          className="input editor"
          id="f-body"
          rows={16}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving" : "Save"}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
