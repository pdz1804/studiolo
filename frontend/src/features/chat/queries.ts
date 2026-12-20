import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const chatKeys = {
  threads: ["threads"] as const,
  thread: (id: string) => ["thread", id] as const,
  usage: (id: string) => ["thread", id, "usage"] as const,
};

export const useThreads = () => useQuery({ queryKey: chatKeys.threads, queryFn: api.threads });

export function useThread(id: string | undefined) {
  return useQuery({
    queryKey: chatKeys.thread(id ?? ""),
    queryFn: () => api.thread(id ?? ""),
    enabled: Boolean(id),
  });
}

export function useThreadUsage(id: string | undefined) {
  return useQuery({
    queryKey: chatKeys.usage(id ?? ""),
    queryFn: () => api.threadUsage(id ?? ""),
    enabled: Boolean(id),
  });
}

export function refreshThreads(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) => {
      const [first, , third] = query.queryKey;
      return first === "threads" || (first === "thread" && third !== "usage");
    },
  });
}

export function refreshUsage(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) => query.queryKey[0] === "thread" && query.queryKey[2] === "usage",
  });
}
