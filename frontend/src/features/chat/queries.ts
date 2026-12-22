import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const chatKeys = {
  threads: ["threads"] as const,
  thread: (id: string) => ["thread", id] as const,
  settings: ["chat-settings"] as const,
};

export const useThreads = () => useQuery({ queryKey: chatKeys.threads, queryFn: api.threads });

export const useChatSettings = () =>
  useQuery({ queryKey: chatKeys.settings, queryFn: api.chatSetting });

export function useThread(id: string | undefined) {
  return useQuery({
    queryKey: chatKeys.thread(id ?? ""),
    queryFn: () => api.thread(id ?? ""),
    enabled: Boolean(id),
  });
}

export function refreshThreads(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) =>
      ["threads", "thread", "chat-settings"].includes(String(query.queryKey[0])),
  });
}
