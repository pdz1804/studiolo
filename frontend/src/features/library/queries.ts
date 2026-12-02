import { keepPreviousData, type QueryClient, useQuery } from "@tanstack/react-query";
import { api, type NotesListInput } from "../../api/actions";

export const keys = {
  collections: ["collections"] as const,
  tags: ["tags"] as const,
  notes: (input: NotesListInput) => ["notes", input] as const,
  note: (id: string) => ["note", id] as const,
  review: ["review"] as const,
  trash: ["trash"] as const,
  capture: (id: string) => ["capture", id] as const,
};

/** Every library read can change after any write, so writes refresh them all. */
export function refreshLibrary(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) =>
      ["collections", "tags", "notes", "note", "review", "trash", "recall"].includes(
        String(query.queryKey[0]),
      ),
  });
}

export const useCollections = () =>
  useQuery({ queryKey: keys.collections, queryFn: api.collections });

export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: api.tags });

export const useReviewItems = () => useQuery({ queryKey: keys.review, queryFn: api.reviewList });

export const useTrash = () => useQuery({ queryKey: keys.trash, queryFn: api.trash });

export function useNotes(input: NotesListInput) {
  return useQuery({
    queryKey: keys.notes(input),
    queryFn: () => api.notes(input),
    placeholderData: keepPreviousData,
  });
}

export function useNote(id: string | undefined) {
  return useQuery({
    queryKey: keys.note(id ?? ""),
    queryFn: () => api.note(id ?? ""),
    enabled: Boolean(id),
  });
}
