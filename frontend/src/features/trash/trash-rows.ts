import { type QueryClient, useQueries } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { agentKeys, refreshAgents } from "../agents/queries";
import { chatKeys, refreshThreads } from "../chat/queries";
import { keys as libraryKeys, refreshLibrary } from "../library/queries";

/**
 * Everything the Trash page can show, whatever module it came from. A module adds one branch to
 * `useTrashRows` (its list), `restoreRow` (how it comes back) and `KIND_LABEL`; the page itself
 * does not change.
 */
export type TrashKind = "note" | "collection" | "thread" | "agent";

export type TrashRow = {
  key: string;
  kind: TrashKind;
  id: string;
  title: string;
  /** When it was deleted; agents live in files and have no timestamp. */
  deletedAt: string | null;
  /** Only Library items can be deleted for good from here. */
  canPurge: boolean;
};

export const KIND_LABEL: Record<TrashKind, string> = {
  note: "Note",
  collection: "Collection",
  thread: "Chat",
  agent: "Agent",
};

export function useTrashRows(): { rows: TrashRow[]; isPending: boolean; error: unknown } {
  const [library, threads, agents] = useQueries({
    queries: [
      { queryKey: libraryKeys.trash, queryFn: api.trash },
      { queryKey: chatKeys.threads, queryFn: api.threads },
      { queryKey: agentKeys.agents, queryFn: api.agents },
    ],
  });
  const rows: TrashRow[] = [
    ...(library.data?.items ?? []).map((i) => ({
      key: `${i.kind}-${i.id}`,
      kind: i.kind,
      id: i.id,
      title: i.title,
      deletedAt: i.deleted_at,
      canPurge: true,
    })),
    ...(threads.data?.trashed ?? []).map((t) => ({
      key: `thread-${t.id}`,
      kind: "thread" as const,
      id: t.id,
      title: t.title,
      deletedAt: t.deleted_at ?? null,
      canPurge: false,
    })),
    ...(agents.data?.trashed ?? []).map((a) => ({
      key: `agent-${a.id}`,
      kind: "agent" as const,
      id: a.id,
      title: a.spec?.name ?? a.id,
      deletedAt: null,
      canPurge: false,
    })),
  ].sort(
    (a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || a.key.localeCompare(b.key),
  );
  return {
    rows,
    isPending: library.isPending || threads.isPending || agents.isPending,
    error: library.error ?? threads.error ?? agents.error,
  };
}

/** Bring one row back, then refresh every list it may appear in. */
export async function restoreRow(row: TrashRow, client: QueryClient): Promise<void> {
  if (row.kind === "thread") await api.restoreThread(row.id);
  else if (row.kind === "agent") await api.restoreAgent(row.id);
  else await api.restoreFromTrash({ kind: row.kind, id: row.id });
  await Promise.all([refreshLibrary(client), refreshThreads(client), refreshAgents(client)]);
}
