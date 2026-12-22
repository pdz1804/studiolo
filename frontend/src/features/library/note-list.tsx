import { useEffect, useState } from "react";
import type { NoteSummary } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDate, plainSnippet, shortId } from "../../ui/format";
import { Tag, untrustedLabel } from "../../ui/tag";
import { type LibrarySearch, type LibrarySort, toNotesInput } from "./library-search";
import { useCollections, useNotes } from "./queries";

type Props = {
  search: LibrarySearch;
  onChange: (patch: Partial<LibrarySearch>) => void;
};

/** Debounced local text so typing does not refetch on every keystroke. */
function SearchBox({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onCommit(text), 250);
    return () => clearTimeout(timer);
  }, [text, value, onCommit]);
  return (
    <>
      <label className="sr" htmlFor="libq">
        Search notes
      </label>
      <input
        id="libq"
        className="input"
        type="search"
        placeholder="Search notes"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </>
  );
}

function NoteRow({
  note,
  current,
  onOpen,
  collection,
}: {
  note: NoteSummary;
  current: boolean;
  onOpen: () => void;
  collection: string;
}) {
  return (
    <li>
      <button
        type="button"
        className="note-row"
        data-note-id={note.id}
        aria-current={current}
        onClick={onOpen}
      >
        <span className="nr-top">
          <span className="idf">{shortId(note.id)}</span>
          {note.status === "draft" && <Tag kind="draft">Draft</Tag>}
          {note.tainted && <Tag kind="web">{untrustedLabel(note.writer)}</Tag>}
          <span className="muted sm nr-date">{formatDate(note.updated)}</span>
        </span>
        <span className="nr-title">{note.title}</span>
        {note.snippet && <span className="nr-snip">{plainSnippet(note.snippet)}</span>}
        <span className="nr-meta">
          {collection}
          {note.tags.length > 0 && ` · ${note.tags.map((t) => `#${t}`).join(" ")}`}
        </span>
      </button>
    </li>
  );
}

function heading(search: LibrarySearch, collectionName: string | undefined): string {
  if (search.c === "unfiled") return "Unfiled";
  if (!search.c || search.c === "all") return "All notes";
  return collectionName ?? "Collection";
}

export function NoteList({ search, onChange }: Props) {
  const notes = useNotes(toNotesInput(search));
  const collections = useCollections();
  const names = new Map((collections.data?.collections ?? []).map((c) => [c.id, c.name]));
  const list = notes.data?.notes ?? [];

  return (
    <section className="list-pane" aria-label="Notes">
      <div className="list-h">
        <h1 className="view-title" tabIndex={-1} data-list-heading>
          {heading(search, names.get(search.c ?? ""))}
        </h1>
        <div className="list-tools">
          <SearchBox value={search.q ?? ""} onCommit={(q) => onChange({ q: q || undefined })} />
          <label className="sr" htmlFor="libsort">
            Sort notes
          </label>
          <select
            id="libsort"
            className="input"
            value={search.sort ?? "updated"}
            onChange={(e) => onChange({ sort: e.target.value as LibrarySort })}
          >
            <option value="updated">Recently edited</option>
            <option value="created">Recently created</option>
            <option value="title">Title A to Z</option>
          </select>
        </div>
        {search.tag && (
          <p className="muted sm">
            Filtered by #{search.tag}{" "}
            <button className="lnk" type="button" onClick={() => onChange({ tag: undefined })}>
              clear
            </button>
          </p>
        )}
      </div>
      {notes.isError && (
        <p className="err" role="alert">
          {toApiError(notes.error).message}
        </p>
      )}
      {notes.isPending ? (
        <p className="muted">Loading notes</p>
      ) : list.length === 0 ? (
        <div className="empty">
          <b>{search.q ? `No note matches "${search.q}".` : "No notes here yet."}</b>
          <p>
            {search.q
              ? "Try fewer words. Search ignores Vietnamese diacritics."
              : "Paste a link in Capture at the top, or press New note to write one."}
          </p>
        </div>
      ) : (
        <>
          <ul className="note-list">
            {list.map((note) => (
              <NoteRow
                key={note.id}
                note={note}
                current={note.id === search.note}
                collection={(note.collection_id && names.get(note.collection_id)) || "Unfiled"}
                onOpen={() => onChange({ note: note.id, tab: undefined, edit: undefined })}
              />
            ))}
          </ul>
          {(notes.data?.total ?? 0) > list.length && (
            <p className="muted sm">
              Showing the first {list.length} of {notes.data?.total} notes. Narrow the list with
              search, a collection or a tag.
            </p>
          )}
        </>
      )}
    </section>
  );
}
