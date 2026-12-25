import { useQuery } from "@tanstack/react-query";
import { actOk } from "../../api/client";
import type { CaptureStatus } from "../../api/generated";
import { captureDismiss, captureList, captureRetry, captureUndismiss } from "../../api/generated";
import { useReviewItems } from "../library/queries";

const opts = { throwOnError: true } as const;

/** Actions behind the "Captures that didn't work" group. */
export const failedCaptureApi = {
  list: (filter: "failed" | "dismissed") => actOk(() => captureList({ ...opts, body: { filter } })),
  retry: (snapshot_id: string) => actOk(() => captureRetry({ ...opts, body: { snapshot_id } })),
  dismiss: (snapshot_id: string) => actOk(() => captureDismiss({ ...opts, body: { snapshot_id } })),
  undismiss: (snapshot_id: string) =>
    actOk(() => captureUndismiss({ ...opts, body: { snapshot_id } })),
};

// Keyed under "review" so the library-wide refresh (every live event) also refreshes these.
export const failedKey = (filter: "failed" | "dismissed") =>
  ["review", "captures", filter] as const;

export const useFailedCaptures = (filter: "failed" | "dismissed" = "failed", enabled = true) =>
  useQuery({
    queryKey: failedKey(filter),
    queryFn: () => failedCaptureApi.list(filter),
    enabled,
  });

/**
 * What the Inbox badge counts: drafts waiting for the owner plus captures that did not work.
 * A read that fails keeps its last known number (the query keeps its data); `null` means a read
 * failed before any number was known, so the badge must say "?" instead of a false 0.
 */
export function useToReviewCount(): number | null {
  const drafts = useReviewItems();
  const failed = useFailedCaptures("failed");
  const unknown = (q: { isError: boolean; data: unknown }) => q.isError && q.data === undefined;
  if (unknown(drafts) || unknown(failed)) return null;
  return (drafts.data?.items.length ?? 0) + (failed.data?.total ?? 0);
}

export type StepName = NonNullable<CaptureStatus["failed_step"]>;

/** The step that failed, in words the owner uses. */
export const STEP_LABEL: Record<StepName, string> = {
  fetch: "Could not fetch",
  extract: "Could not read",
  distill: "Could not draft",
  waiting_for_model: "Waiting for a drafting model",
};

/** A link target only when it is a plain web address; anything else stays text. */
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}
