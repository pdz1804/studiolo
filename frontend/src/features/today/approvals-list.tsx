import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { type ApprovalRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { agentKeys, refreshAgents } from "../agents/queries";
import { type BatchCheck, batchCheck } from "../approvals/batch-eligibility";
import { reveal } from "../approvals/visible-text";
import { proposerName } from "../board/proposal-strip";
import { ApprovalCard } from "../chat/approval-card";

type Decision = "approve" | "deny";

type BatchResult = {
  id: string;
  summary: string;
  decision: Decision;
  ok: boolean;
  message: string | null;
};

function BatchRow({
  approval,
  check,
  selected,
  busy,
  onToggle,
}: {
  approval: ApprovalRecord;
  check: BatchCheck;
  selected: boolean;
  busy: boolean;
  onToggle: (id: string, on: boolean) => void;
}) {
  const reasonId = useId();
  const summary = approval.summary ?? approval.action;
  return (
    <li className="today-approval today-approval-inline" data-approval-id={approval.id}>
      <div className="ap-pick">
        <label>
          <input
            type="checkbox"
            checked={selected}
            disabled={!check.canSelect || busy}
            aria-label={`Select ${summary}`}
            aria-describedby={check.reason ? reasonId : undefined}
            onChange={(event) => onToggle(approval.id, event.target.checked)}
          />
          <span className="sm" id={check.reason ? reasonId : undefined}>
            {check.canSelect ? "Include in this batch" : check.reason}
          </span>
        </label>
        <span className="muted sm">Asked by {proposerName(approval.actor)}.</span>
      </div>
      <ApprovalCard approvalId={approval.id} action={approval.action} listedApproval={approval} />
    </li>
  );
}

/**
 * Every waiting request with its card, plus a batch for the ones whose change is fully shown.
 * Each decision still goes through `approvals.decide`, and each result is reported on its own.
 */
export function ApprovalsList({ approvals }: { approvals: ApprovalRecord[] }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [results, setResults] = useState<BatchResult[] | null>(null);
  // Same key as the card reads, so the preview is fetched once and shared.
  const previews = useQueries({
    queries: approvals.map((approval) => ({
      queryKey: [...agentKeys.approvals, approval.id, "preview"],
      queryFn: () => api.approval(approval.id),
    })),
  });
  const checks = previews.map((query) => {
    const failed = query.isError && query.data === undefined;
    return batchCheck(query.data, failed, query.data?.preview ?? null);
  });
  const eligible = new Set(
    approvals.filter((_, index) => checks[index]?.canSelect).map((a) => a.id),
  );
  const chosen = approvals.filter(
    (approval) => eligible.has(approval.id) && selected.has(approval.id),
  );
  const allChosen = eligible.size > 0 && chosen.length === eligible.size;

  const batch = useMutation({
    mutationFn: async ({
      decision,
      items,
      summaries,
    }: {
      decision: Decision;
      items: ApprovalRecord[];
      summaries: Record<string, string>;
    }) => {
      const done: BatchResult[] = [];
      for (const item of items) {
        const summary = summaries[item.id] ?? item.action;
        try {
          await api.decideApproval({ approval_id: item.id, decision });
          done.push({ id: item.id, summary, decision, ok: true, message: null });
        } catch (error) {
          done.push({
            id: item.id,
            summary,
            decision,
            ok: false,
            message: toApiError(error).message,
          });
        }
      }
      return done;
    },
    onSuccess: async (done, variables) => {
      setResults(done);
      setSelected(new Set());
      await refreshAgents(client);
      if (variables.items.some((item) => item.action === "memory.propose")) {
        await client.invalidateQueries({ queryKey: ["memory"] });
      }
      await client.invalidateQueries({ queryKey: ["notes"] });
      await client.invalidateQueries({ queryKey: ["board"] });
    },
  });

  const busy = batch.isPending;
  const toggle = (id: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const toggleAll = (on: boolean) => {
    setSelected(on ? new Set(eligible) : new Set());
  };
  const runBatch = (decision: Decision) => {
    if (chosen.length === 0) return;
    setResults(null);
    const summaries = Object.fromEntries(
      approvals.map((approval) => [approval.id, approval.summary ?? approval.action]),
    );
    batch.mutate({ decision, items: chosen, summaries });
  };
  const approving = busy && batch.variables?.decision === "approve";
  const denying = busy && batch.variables?.decision === "deny";

  return (
    <>
      {approvals.length > 0 && (
        <div className="ap-batch-bar">
          <p className="muted sm ap-batch-hint">
            Select requests to decide together. Out-of-date cards and changes that could not be
            found stay on their own card.
          </p>
          <div className="row-acts">
            <label className="ap-batch-all">
              <input
                type="checkbox"
                checked={allChosen}
                disabled={busy || eligible.size === 0}
                onChange={(event) => toggleAll(event.target.checked)}
              />
              <span className="sm">Select all that can join</span>
            </label>
            <button
              type="button"
              className="btn primary sm"
              disabled={busy || chosen.length === 0}
              onClick={() => runBatch("approve")}
            >
              {approving ? "Approving…" : `Approve selected (${chosen.length})`}
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={busy || chosen.length === 0}
              onClick={() => runBatch("deny")}
            >
              {denying ? "Denying…" : `Deny selected (${chosen.length})`}
            </button>
          </div>
        </div>
      )}
      {results && (
        <div className="ap-batch-results" role="status">
          <p className="sm">
            <b>Batch results</b>
          </p>
          <ul>
            {results.map((result) => (
              <li key={result.id} data-result-id={result.id} className="sm">
                <span className={result.ok ? "ap-result-ok" : "ap-result-fail"}>
                  {result.ok
                    ? result.decision === "approve"
                      ? "Approved"
                      : "Denied"
                    : `Not ${result.decision === "approve" ? "approved" : "denied"}`}
                </span>{" "}
                <bdi>{reveal(result.summary)}</bdi>
                {result.message && <span> — {result.message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {approvals.length === 0 ? (
        <p className="muted sm">Nothing is waiting for your approval.</p>
      ) : (
        <ul className="today-approval-list">
          {approvals.map((approval, index) => (
            <BatchRow
              key={approval.id}
              approval={approval}
              check={checks[index] ?? { canSelect: false, reason: null }}
              selected={eligible.has(approval.id) && selected.has(approval.id)}
              busy={busy}
              onToggle={toggle}
            />
          ))}
        </ul>
      )}
    </>
  );
}
