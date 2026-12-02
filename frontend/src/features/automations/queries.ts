import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const automationKeys = {
  list: ["automations"] as const,
  runs: (id: string) => ["automation-runs", id] as const,
};

export const useAutomations = () =>
  useQuery({ queryKey: automationKeys.list, queryFn: api.automations });

export const useAutomationRuns = (id: string | undefined) =>
  useQuery({
    queryKey: automationKeys.runs(id ?? ""),
    queryFn: () => api.automationRuns(id ?? ""),
    enabled: id !== undefined,
  });

export function refreshAutomations(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    predicate: (query) => ["automations", "automation-runs"].includes(String(query.queryKey[0])),
  });
}
