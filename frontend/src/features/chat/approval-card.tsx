import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef } from "react";
import { type ApprovalRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { refreshAgents, useApprovals } from "../agents/queries";
import { ChangeView, StaleNote, sentence } from "../approvals/change-view";

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

function timeOf(iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? ` at ${TIME.format(date)}` : "";
}

/** What the request is, in words: the preview's summary, or the action's id when it has none. */
function summaryOf(record: ApprovalRecord | undefined, action: string): string {
  return record?.preview?.summary ?? action;
}

const CHECK = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M4 12.5l5 5L20 6.5" />
  </svg>
);

/**
 * A write the assistant asked for, held until the owner decides. While it waits the card shows
 * exactly what would change, before and after; once decided it folds to one line.
 */
export function ApprovalCard({ approvalId, action }: { approvalId: string; action: string }) {
  const toast = useToast();
  const client = useQueryClient();
  const approvals = useApprovals();
  const titleId = useId();
  const staleId = useId();
  const record: ApprovalRecord | undefined = approvals.data?.approvals.find(
    (a) => a.id === approvalId,
  );
  const decide = useMutation({
    mutationFn: (decision: "approve" | "deny") =>
      api.decideApproval({ approval_id: approvalId, decision }),
    onSuccess: async () => {
      await refreshAgents(client);
      await client.invalidateQueries({ queryKey: ["notes"] });
      await client.invalidateQueries({ queryKey: ["board"] });
    },
    onError: async (e) => {
      toast(toApiError(e).message);
      await refreshAgents(client); // the card may now show that its target changed
    },
  });
  const pending = record?.status === "pending";
  // The pressed button goes with the card: keep the keyboard on the line that replaces it.
  const line = useRef<HTMLParagraphElement>(null);
  const wasPending = useRef(false);
  useEffect(() => {
    if (pending) wasPending.current = true;
    else if (wasPending.current && record) {
      wasPending.current = false;
      line.current?.focus();
    }
  }, [pending, record]);

  if (!record) return <p className="muted sm">Loading the request.</p>;
  const summary = summaryOf(record, action);
  if (!pending) {
    const verb = record.status === "approved" ? "approved" : "declined";
    return (
      <p className="q-record" ref={line} tabIndex={-1}>
        {CHECK}
        <span>
          You {verb} “{summary}”{timeOf(record.decided_at)}
        </span>
      </p>
    );
  }
  const preview = record.preview;
  const blocked = preview?.can_apply === false;
  return (
    <section className="ap-card" aria-labelledby={titleId}>
      <div className="q-head">
        <b id={titleId}>{preview ? `${sentence(summary)}?` : `Allow ${action}?`}</b>
        <span className="q-tag">Needs your OK</span>
      </div>
      {record.tainted && (
        <p className="muted sm">Influenced by untrusted web content, so it always asks.</p>
      )}
      {preview ? (
        <>
          {preview.target && <p className="ap-target">{preview.target}</p>}
          <StaleNote preview={preview} id={staleId} />
          <ChangeView preview={preview} />
        </>
      ) : (
        <pre className="step-detail">{JSON.stringify(record.input, null, 2)}</pre>
      )}
      <div className="row-acts">
        <button
          type="button"
          className="btn primary"
          disabled={decide.isPending || blocked}
          aria-describedby={blocked ? staleId : undefined}
          onClick={() => decide.mutate("approve")}
        >
          Approve
        </button>
        <button
          type="button"
          className="btn"
          disabled={decide.isPending}
          onClick={() => decide.mutate("deny")}
        >
          Deny
        </button>
      </div>
    </section>
  );
}
