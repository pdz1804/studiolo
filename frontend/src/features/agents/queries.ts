import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const agentKeys = {
  agents: ["agents"] as const,
  profiles: ["profiles"] as const,
  approvals: ["approvals"] as const,
  run: (id: string, fullStep?: number) => ["run", id, fullStep ?? null] as const,
};

export const useAgents = () => useQuery({ queryKey: agentKeys.agents, queryFn: api.agents });

export const useProfiles = () => useQuery({ queryKey: agentKeys.profiles, queryFn: api.profiles });

/** Every approval (pending and decided), so a trace can show how each ask ended. */
export const useApprovals = () =>
  useQuery({ queryKey: agentKeys.approvals, queryFn: () => api.approvals() });

/** Agents and approvals change from several screens and from the event stream. */
export function refreshAgents(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) =>
      ["agents", "approvals", "run", "profiles"].includes(String(query.queryKey[0])),
  });
}
