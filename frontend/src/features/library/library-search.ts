import type { NotesListInput } from "../../api/actions";

export type LibrarySort = "updated" | "created" | "title";
export type LibraryTab = "note" | "details" | "history";

/** URL state of the Library: which list, which note, which tab. Reloadable and linkable. */
export type LibrarySearch = {
  /** "all" (default), "review", "unfiled", or a collection id. */
  c?: string;
  tag?: string;
  q?: string;
  sort?: LibrarySort;
  /** A note id, or "new" while writing a new note. */
  note?: string;
  tab?: LibraryTab;
  edit?: boolean;
};

const SORTS: readonly LibrarySort[] = ["updated", "created", "title"];
const TABS: readonly LibraryTab[] = ["note", "details", "history"];

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

export function validateLibrarySearch(raw: Record<string, unknown>): LibrarySearch {
  const sort = SORTS.find((s) => s === raw.sort);
  const tab = TABS.find((t) => t === raw.tab);
  return {
    c: text(raw.c),
    tag: text(raw.tag),
    q: text(raw.q),
    sort: sort === "updated" ? undefined : sort,
    note: text(raw.note),
    tab: tab === "note" ? undefined : tab,
    edit: raw.edit === true || raw.edit === "true" ? true : undefined,
  };
}

/** Translate the URL state into the notes.list input. */
export function toNotesInput(search: LibrarySearch): NotesListInput {
  const sort = search.sort ?? "updated";
  const input: NotesListInput = {
    sort,
    direction: sort === "title" ? "asc" : "desc",
    limit: 200,
  };
  if (search.c === "unfiled") input.unfiled = true;
  else if (search.c && search.c !== "all" && search.c !== "review") input.collection_id = search.c;
  if (search.tag) input.tag = search.tag;
  if (search.q?.trim()) input.q = search.q.trim();
  return input;
}
