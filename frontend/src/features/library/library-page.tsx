import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { CollectionsRail } from "./collections-rail";
import type { LibrarySearch } from "./library-search";
import { NoteList } from "./note-list";
import { NoteReader } from "./note-reader";

export function LibraryPage() {
  const search = useSearch({ from: "/library" });
  const navigate = useNavigate({ from: "/library" });

  const change = useCallback(
    (patch: Partial<LibrarySearch>) => {
      // Typing in the search box or changing the sort must not fill the back button.
      const replace = Object.keys(patch).every((key) => key === "q" || key === "sort");
      return navigate({ search: (prev) => ({ ...prev, ...patch }), replace });
    },
    [navigate],
  );

  // On a phone the list and the reader are two screens; the URL (`note`) says which one is showing.
  const screen = search.note ? "reader" : "list";
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll back to the top whenever the screen changes
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 640px)").matches) window.scrollTo?.(0, 0);
  }, [screen]);
  return (
    <div className="lib" data-screen={screen}>
      <CollectionsRail search={search} onChange={change} />
      <NoteList search={search} onChange={change} />
      <NoteReader search={search} onChange={change} />
    </div>
  );
}
