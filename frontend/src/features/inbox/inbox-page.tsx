import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { ReviewInbox } from "../review/review-inbox";
import "./inbox.css";

export type InboxSearch = { note?: string };

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

export function validateInboxSearch(raw: Record<string, unknown>): InboxSearch {
  return { note: text(raw.note) };
}

export function InboxPage() {
  const search = useSearch({ from: "/inbox" });
  const navigate = useNavigate({ from: "/inbox" });
  // On a phone the list and the draft are two screens; the URL (`note`) says which one is showing.
  const screen = search.note ? "reader" : "list";
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll back to the top whenever the screen changes
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 640px)").matches) window.scrollTo?.(0, 0);
  }, [screen]);
  const select = useCallback(
    (note: string | undefined) =>
      navigate({ search: (prev) => ({ ...prev, note }), replace: false }),
    [navigate],
  );
  return (
    <div className="lib inbox-view" data-screen={screen}>
      <ReviewInbox
        selected={search.note}
        onSelect={(note) => void select(note)}
        onOpenNote={(note) => void navigate({ to: "/library", search: { note } })}
      />
    </div>
  );
}
