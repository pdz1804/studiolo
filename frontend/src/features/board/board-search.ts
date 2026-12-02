/** URL state of the Board: which layout, which task is open, and whether it is being edited. */
export type BoardSearch = {
  view?: "list";
  task?: string;
  edit?: boolean;
  /** Open the Inbox quick-add on arrival (the palette's "New task"); cleared once used. */
  add?: boolean;
};

export function validateBoardSearch(raw: Record<string, unknown>): BoardSearch {
  return {
    view: raw.view === "list" ? "list" : undefined,
    task: typeof raw.task === "string" && raw.task !== "" ? raw.task : undefined,
    edit: raw.edit === true || raw.edit === "true" ? true : undefined,
    add: raw.add === true || raw.add === "true" ? true : undefined,
  };
}
