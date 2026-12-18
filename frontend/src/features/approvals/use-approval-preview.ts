import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { agentKeys } from "../agents/queries";

/**
 * What one waiting request would change, read for the card that shows it. The key sits under the
 * approvals key, so whatever refreshes approvals reads it again.
 */
export function useApprovalPreview(approvalId: string, enabled = true) {
  const query = useQuery({
    queryKey: [...agentKeys.approvals, approvalId, "preview"],
    queryFn: () => api.approval(approvalId),
    enabled,
  });
  // A request decided elsewhere carries no changes; it must not read as "nothing changes".
  const record = query.data?.status === "pending" ? query.data : undefined;
  return {
    /** True once there is something to judge by; Approve stays off until then. */
    approval: query.data,
    ready: record !== undefined,
    preview: record?.preview ?? null,
    tainted: record?.tainted ?? false,
    failed: query.isError && query.data === undefined,
    retry: () => void query.refetch(),
  };
}
