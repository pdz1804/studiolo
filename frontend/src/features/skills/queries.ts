import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const skillKeys = { skills: ["skills"] as const };

/** A skill folder dropped in by hand shows up without a restart: the list is re-read every few seconds. */
export const SKILLS_REFETCH_MS = 5000;

export const useSkills = () =>
  useQuery({
    queryKey: skillKeys.skills,
    queryFn: api.skills,
    refetchInterval: SKILLS_REFETCH_MS,
  });

export function refreshSkills(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: skillKeys.skills });
}
