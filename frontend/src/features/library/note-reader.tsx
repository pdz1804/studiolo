import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, type NoteDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime, shortId } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { Tabs } from "../../ui/tabs";
import { Tag } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import type { LibrarySearch, LibraryTab } from "./library-search";
import { focusNoteRow, neighbourNoteId } from "./list-focus";
import { NoteDetails } from "./note-details";
import { NoteEditor } from "./note-editor";
import { NoteHistory } from "./note-history";
import { keys, refreshLibrary, useCollections, useNote } from "./queries";
import { ReaderBack } from "./reader-back";
import { RecallBar } from "./recall-bar";

type Props = {
  search: LibrarySearch;
  /** Resolves once the URL has changed, so callers can clean up after the old view is gone. */
  onChange: (patch: Partial<LibrarySearch>) => void | Promise<void>;
};

const TABS: ReadonlyArray<{ key: LibraryTab; label: string }> = [
  { key: "note", label: "Note" },
  { key: "details", label: "Details" },
  { key: "history", label: "History" },
];

function NoteView({ note, search, onChange }: { note: NoteDetail } & Props) {
  const client = useQueryClient();
  const toast = useToast();
  const collections = useCollections();
  const [confirming, setConfirming] = useState(false);
  const tab = search.tab ?? "note";
  const collectionName =
    collections.data?.collections.find((c) => c.id === note.collection_id)?.name ?? "Unfiled";

  const remove = useMutation({
    mutationFn: () => api.deleteNote(note.id),
    // Remember the neighbour before the list can change, so focus has somewhere to land.
    onMutate: () => ({ neighbour: neighbourNoteId(note.id) }),
    onSuccess: async (_result, _vars, context) => {
      const next = context?.neighbour;
      setConfirming(false);
      // Leave the note first and only then drop its cache, so it never flashes "no longer exists".
      await onChange({ note: undefined, tab: undefined, edit: undefined });
      client.removeQueries({ queryKey: keys.note(note.id) });
      await refreshLibrary(client);
      focusNoteRow(next, note.id);
      toast(`"${note.title}" moved to Trash. Undo with Ctrl+Z or from Trash.`, {
        undo: () => {
          api
            .restoreNote(note.id)
            .then(() => refreshLibrary(client))
            .then(() =>
              toast(`Restored "${note.title}"`, {
                action: { label: "Open", run: () => void onChange({ note: note.id }) },
              }),
            )
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => {
      setConfirming(false);
      toast(toApiError(e).message);
    },
  });

  const duplicate = useMutation({
    mutationFn: () => api.duplicateNote(note.id),
    onSuccess: async (copy) => {
      await refreshLibrary(client);
      onChange({ note: copy.id, tab: undefined });
      toast(`Duplicated as "${copy.title}"`);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <article className="note">
      <header className="note-h">
        <div className="note-meta">
          <span className="idf">{shortId(note.id)}</span> · {collectionName} ·{" "}
          {note.status === "draft" ? "draft" : "accepted"} · edited {formatDateTime(note.updated)}
        </div>
        <h2 className="note-title">{note.title}</h2>
        <div className="actbar">
          <button className="btn sm" type="button" onClick={() => onChange({ edit: true })}>
            Edit
          </button>
          <button
            className="btn sm"
            type="button"
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate()}
          >
            Duplicate
          </button>
          <button
            className="btn ghost sm danger-txt"
            type="button"
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
          {note.tainted && <Tag kind="web">From the web, untrusted</Tag>}
        </div>
        {confirming && (
          <div className="confirm" role="alert">
            <span>Move this note to Trash? You can restore it from Trash.</span>
            <button
              className="btn danger sm"
              type="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Move to Trash
            </button>
            <button className="btn ghost sm" type="button" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        )}
        {note.status === "accepted" && <RecallBar noteId={note.id} />}
        <Tabs
          tabs={TABS.map((t) => ({
            key: t.key,
            label: t.key === "history" ? `${t.label} · ${note.history.length}` : t.label,
          }))}
          value={tab}
          onChange={(key) => onChange({ tab: key })}
          label="Note sections"
          idPrefix="note"
        />
      </header>
      <div
        className="note-body"
        id="note-panel"
        role="tabpanel"
        aria-labelledby={`note-tab-${tab}`}
      >
        {tab === "details" && <NoteDetails note={note} collectionName={collectionName} />}
        {tab === "history" && <NoteHistory note={note} />}
        {tab === "note" &&
          (note.body.trim() ? (
            <Markdown source={note.body} />
          ) : (
            <p className="muted">This note is empty. Choose Edit to write in it.</p>
          ))}
      </div>
    </article>
  );
}

/** On a narrow screen the reader sits below the list, so bring it into view when a note opens. */
function useRevealOnNarrow(id: string | undefined) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!id) return;
    const narrow = window.matchMedia?.("(max-width: 900px)").matches;
    if (narrow) ref.current?.scrollIntoView?.({ block: "start" });
  }, [id]);
  return ref;
}

export function NoteReader({ search, onChange }: Props) {
  const id = search.note;
  const readerRef = useRevealOnNarrow(id);
  const creating = id === "new";
  const query = useNote(creating ? undefined : id);
  const back = (
    <ReaderBack
      to="notes"
      onBack={() => onChange({ note: undefined, tab: undefined, edit: undefined })}
    />
  );

  if (!id) {
    return (
      <section className="reader" aria-label="Note">
        <div className="empty">
          <b>Pick a note to read it.</b>
          <p>Everything about a note shows here: its text, every field, and its history.</p>
        </div>
      </section>
    );
  }

  if (creating) {
    return (
      <section className="reader" aria-label="Note" ref={readerRef}>
        {back}
        <NoteEditor
          defaultCollection={
            search.c && !["all", "review", "unfiled"].includes(search.c) ? search.c : undefined
          }
          onSaved={(saved) => onChange({ note: saved, edit: undefined, tab: undefined })}
          onSavedAsNew={(created) => onChange({ note: created, edit: undefined, tab: undefined })}
          onCancel={() => onChange({ note: undefined, edit: undefined })}
          onReload={async () => undefined}
        />
      </section>
    );
  }

  return (
    <section className="reader" aria-label="Note" ref={readerRef}>
      {back}
      {query.isPending && <p className="muted">Loading note</p>}
      {query.isError && (
        <div className="empty" role="alert">
          <b>
            {toApiError(query.error).code === "not_found"
              ? "That note no longer exists."
              : "Could not open this note."}
          </b>
          <p>{toApiError(query.error).message}</p>
        </div>
      )}
      {query.data &&
        (search.edit ? (
          <NoteEditor
            key={query.data.id}
            note={query.data}
            onSaved={() => onChange({ edit: undefined })}
            onSavedAsNew={(created) => onChange({ note: created, edit: undefined, tab: undefined })}
            onCancel={() => onChange({ edit: undefined })}
            onReload={() => query.refetch()}
          />
        ) : (
          <NoteView note={query.data} search={search} onChange={onChange} />
        ))}
    </section>
  );
}
