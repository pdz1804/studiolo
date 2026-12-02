import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { ReviewInbox } from "../review/review-inbox";
import { CollectionsRail } from "./collections-rail";
import type { LibrarySearch } from "./library-search";
import { NoteList } from "./note-list";
import { NoteReader } from "./note-reader";
import { useReviewItems } from "./queries";

export function LibraryPage() {
  const search = useSearch({ from: "/library" });
  const navigate = useNavigate({ from: "/library" });
  const review = useReviewItems();

  const change = useCallback(
    (patch: Partial<LibrarySearch>) => {
      // Typing in the search box or changing the sort must not fill the back button.
      const replace = Object.keys(patch).every((key) => key === "q" || key === "sort");
      return navigate({ search: (prev) => ({ ...prev, ...patch }), replace });
    },
    [navigate],
  );

  const inReview = search.c === "review";
  return (
    <div className="lib">
      <CollectionsRail
        search={search}
        reviewCount={review.data?.items.length ?? 0}
        onChange={change}
      />
      {inReview ? (
        <ReviewInbox
          selected={search.note}
          onSelect={(note) => change({ note })}
          onOpenNote={(note) => change({ c: undefined, note, tab: undefined, edit: undefined })}
        />
      ) : (
        <>
          <NoteList search={search} onChange={change} />
          <NoteReader search={search} onChange={change} />
        </>
      )}
    </div>
  );
}
