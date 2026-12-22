import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, type CollectionRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { ImportNotes } from "./import-notes";
import type { LibrarySearch } from "./library-search";
import { refreshLibrary, useCollections, useTags } from "./queries";

type Props = {
  search: LibrarySearch;
  reviewCount: number;
  onChange: (patch: Partial<LibrarySearch>) => void;
};

function Dots() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="3" cy="8" r="1.4" fill="currentColor" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
      <circle cx="13" cy="8" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Inline form: create a collection, or rename/describe/delete one. */
function CollectionForm({
  collection,
  onDone,
  onDeleted,
}: {
  collection?: CollectionRecord;
  onDone: () => void;
  onDeleted?: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(collection?.name ?? "");
  const [description, setDescription] = useState(collection?.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      collection
        ? api.updateCollection({ id: collection.id, name: name.trim(), description })
        : api.createCollection({ name: name.trim(), description }),
    onSuccess: async () => {
      await refreshLibrary(client);
      toast(collection ? "Collection saved" : `Collection "${name.trim()}" created`);
      onDone();
    },
    onError: (e) => setError(toApiError(e).message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCollection(id),
    onSuccess: async (_data, id) => {
      await refreshLibrary(client);
      onDeleted?.();
      toast(`Collection "${collection?.name}" moved to Trash. Its notes are now unfiled.`, {
        undo: () => {
          api
            .restoreCollection(id)
            .then(() => refreshLibrary(client))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the collection a name.");
      return;
    }
    setError(null);
    save.mutate();
  }

  return (
    <form className="rail-form" onSubmit={submit}>
      <label className="sr" htmlFor={`cn-${collection?.id ?? "new"}`}>
        Collection name
      </label>
      <input
        id={`cn-${collection?.id ?? "new"}`}
        className="input"
        placeholder="Collection name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-invalid={error ? true : undefined}
        // biome-ignore lint/a11y/noAutofocus: the owner just asked for this field
        autoFocus
      />
      <label className="sr" htmlFor={`cd-${collection?.id ?? "new"}`}>
        Description
      </label>
      <input
        id={`cd-${collection?.id ?? "new"}`}
        className="input"
        placeholder="What goes here (optional)"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
      <div className="row-acts">
        <button className="btn primary sm" type="submit" disabled={save.isPending}>
          {collection ? "Save" : "Create"}
        </button>
        <button className="btn ghost sm" type="button" onClick={onDone}>
          Cancel
        </button>
        {collection && (
          <button
            className="btn ghost sm danger-txt"
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(collection.id)}
          >
            Delete
          </button>
        )}
      </div>
    </form>
  );
}

export function CollectionsRail({ search, reviewCount, onChange }: Props) {
  const collections = useCollections();
  const tags = useTags();
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);

  const current = search.c ?? "all";
  const list = collections.data?.collections ?? [];
  const unfiled = collections.data?.unfiled_count ?? 0;
  const total = list.reduce((sum, c) => sum + (c.note_count ?? 0), unfiled);
  const pick = (c: string) =>
    onChange({ c: c === "all" ? undefined : c, note: undefined, edit: undefined, tab: undefined });

  return (
    <nav className="rail" aria-label="Collections">
      <div className="rail-h">
        <span>Library</span>
        <div className="rail-acts">
          <ImportNotes />
          <button
            className="btn ghost sm"
            type="button"
            onClick={() => onChange({ note: "new", edit: true, tab: undefined })}
          >
            New note
          </button>
        </div>
      </div>
      <button
        type="button"
        className="rail-i"
        aria-pressed={current === "review"}
        onClick={() => pick("review")}
      >
        <span>To review</span>
        <span className={reviewCount > 0 ? "n accent-n" : "n"}>{reviewCount}</span>
      </button>
      <button
        type="button"
        className="rail-i"
        aria-pressed={current === "all"}
        onClick={() => pick("all")}
      >
        <span>All notes</span>
        <span className="n">{total}</span>
      </button>

      <div className="rail-h sub">
        <span>Collections</span>
        <button
          className="btn ghost sm"
          type="button"
          aria-label="New collection"
          onClick={() => setCreating((v) => !v)}
        >
          + New
        </button>
      </div>
      {creating && <CollectionForm onDone={() => setCreating(false)} />}
      {collections.isError && (
        <p className="err" role="alert">
          Could not load collections.
        </p>
      )}
      {list.map((c) => (
        <div key={c.id}>
          <div className="rail-row">
            <button
              type="button"
              className="rail-i"
              aria-pressed={current === c.id}
              onClick={() => pick(c.id)}
            >
              <span>{c.name}</span>
              <span className="n">{c.note_count ?? 0}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Rename or delete ${c.name}`}
              aria-expanded={managing === c.id}
              onClick={() => setManaging(managing === c.id ? null : c.id)}
            >
              <Dots />
            </button>
          </div>
          {managing === c.id && (
            <CollectionForm
              collection={c}
              onDone={() => setManaging(null)}
              onDeleted={() => {
                setManaging(null);
                if (current === c.id) pick("all");
              }}
            />
          )}
        </div>
      ))}
      <button
        type="button"
        className="rail-i"
        aria-pressed={current === "unfiled"}
        onClick={() => pick("unfiled")}
      >
        <span>Unfiled</span>
        <span className="n">{unfiled}</span>
      </button>

      <div className="rail-h sub">
        <span>Tags</span>
      </div>
      <div className="tagcloud">
        {(tags.data?.tags ?? []).map((t) => (
          <button
            key={t.tag}
            type="button"
            className="tagbtn"
            aria-pressed={search.tag === t.tag}
            onClick={() => onChange({ tag: search.tag === t.tag ? undefined : t.tag })}
          >
            #{t.tag} <span className="n">{t.count}</span>
          </button>
        ))}
        {tags.data && tags.data.tags.length === 0 && <p className="muted sm">No tags yet.</p>}
      </div>
    </nav>
  );
}
