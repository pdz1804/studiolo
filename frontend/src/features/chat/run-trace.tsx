import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type ApprovalRecord, api, type RunDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { agentKeys, refreshAgents, useApprovals } from "../agents/queries";

const KIND_LABEL: Record<string, string> = {
  model_request: "Asked the model",
  tool_call: "Called",
  tool_result: "Got back from",
  approval: "Asked for your approval",
  skill: "Followed the skill",
};

/** The short plain-words line for one step; the raw detail sits underneath. */
export function stepLabel(kind: string, name: string | null): string {
  const label = KIND_LABEL[kind] ?? kind;
  return name ? `${label} ${name}` : label;
}

function ApprovalStep({ approvalId, action }: { approvalId: string; action: string }) {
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

function Steps({ run }: { run: RunDetail }) {
  return (
    <>
      <p className="trace-meta">
        {run.agent_id ? `@${run.agent_id} · ` : ""}
        {run.model_profile ?? "no profile"} · {run.status}
        {run.input_tokens + run.output_tokens > 0
          ? ` · ${run.input_tokens} in / ${run.output_tokens} out tokens`
          : ""}
      </p>
      {run.error && (
        <p className="err" role="alert">
          {run.error}
        </p>
      )}
      <ol className="steps" aria-label="Steps of this answer">
        {run.step_log.map((step) =>
          step.kind === "approval" && step.detail && step.name ? (
            <ApprovalStep key={step.n} approvalId={step.detail} action={step.name} />
          ) : (
            <li key={step.n}>
              <span>{stepLabel(step.kind, step.name)}</span>
              {step.detail && <span className="step-detail">{step.detail}</span>}
            </li>
          ),
        )}
        {run.step_log.length === 0 && (
          <li className="muted">The model answered without any tools.</li>
        )}
      </ol>
    </>
  );
}

/** "Show the steps behind this answer": loads the run only when opened. */
export function RunTrace({ runId, stepCount }: { runId: string; stepCount?: number }) {
  const [open, setOpen] = useState(false);
  const run = useQuery({
    queryKey: agentKeys.run(runId),
    queryFn: () => api.run(runId),
    enabled: open,
  });
  return (
    <details
      className="trace"
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>Show the steps behind this answer{stepCount ? ` (${stepCount})` : ""}</summary>
      {run.isError && (
        <p className="err" role="alert">
          {toApiError(run.error).message}
        </p>
      )}
      {run.isPending && open && <p className="muted sm">Loading the steps</p>}
      {run.data && <Steps run={run.data} />}
    </details>
  );
}
