import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ApprovalRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { refreshAgents, useApprovals } from "../agents/queries";

/** A held write: what it would change, and the buttons that decide it. */
export function ApprovalStep({ approvalId, action }: { approvalId: string; action: string }) {
  const toast = useToast();
  const client = useQueryClient();
  const approvals = useApprovals();
  const record: ApprovalRecord | undefined = approvals.data?.approvals.find(
    (a) => a.id === approvalId,
  );
  const decide = useMutation({
    mutationFn: (decision: "approve" | "deny") =>
      api.decideApproval({ approval_id: approvalId, decision }),
    onSuccess: async (out) => {
      await refreshAgents(client);
      await client.invalidateQueries({ queryKey: ["notes"] });
      toast(out.status === "approved" ? `Approved: ${action} is done` : `Denied: ${action}`);
    },
    onError: (e) => toast(toApiError(e).message),
  });
  const pending = record?.status === "pending";
  return (
    <li className="step-ask">
      <div>
        <b>Waiting for you:</b> <span className="idf">{action}</span>
        {record?.tainted && <span className="tag draft"> influenced by untrusted web content</span>}
      </div>
      {record && <pre className="step-detail">{JSON.stringify(record.input, null, 2)}</pre>}
      {pending ? (
        <span className="row-acts">
          <button
            type="button"
            className="btn primary sm"
            disabled={decide.isPending}
            onClick={() => decide.mutate("approve")}
          >
            Approve
          </button>
          <button
            type="button"
            className="btn ghost sm"
            disabled={decide.isPending}
            onClick={() => decide.mutate("deny")}
          >
            Deny
          </button>
        </span>
      ) : (
        <span className="muted sm">
          {record ? `You ${record.status === "approved" ? "approved" : "denied"} this.` : "Loading"}
        </span>
      )}
    </li>
  );
}
