import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const boardKeys = {
  tasks: ["board", "tasks"] as const,
  task: (id: string) => ["board", "task", id] as const,
  proposals: ["board", "proposals"] as const,
  forNote: (noteId: string) => ["board", "for-note", noteId] as const,
};

/** Board reads, plus the note reader and Trash, which change whenever a task does. */
export function refreshBoard(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) => ["board", "note", "trash"].includes(String(query.queryKey[0])),
  });
}

export const useTasks = () => useQuery({ queryKey: boardKeys.tasks, queryFn: () => api.tasks() });

export const useProposals = () =>
  useQuery({ queryKey: boardKeys.proposals, queryFn: api.proposals });

export function useTask(id: string | undefined) {
  return useQuery({
    queryKey: boardKeys.task(id ?? ""),
    queryFn: () => api.task(id ?? ""),
    enabled: Boolean(id),
  });
}

export function useTasksForNote(noteId: string) {
  return useQuery({
    queryKey: boardKeys.forNote(noteId),
    queryFn: () => api.tasksForNote(noteId),
  });
}
