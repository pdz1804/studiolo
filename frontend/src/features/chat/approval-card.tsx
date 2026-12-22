import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef } from "react";
import { type ApprovalRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { refreshAgents, useApprovals } from "../agents/queries";
import {
  ChangeView,
  isUnpinpointed,
  PreviewWait,
  StaleNote,
  sentence,
  UnpinpointedNote,
} from "../approvals/change-view";
import { useApprovalPreview } from "../approvals/use-approval-preview";
import { reveal } from "../approvals/visible-text";

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

function timeOf(iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? ` at ${TIME.format(date)}` : "";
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
export function ApprovalCard({
  approvalId,
  action,
  onDecision,
  listedApproval,
}: {
  approvalId: string;
  action: string;
  listedApproval?: ApprovalRecord;
  onDecision?: (decision: "approve" | "deny") => void;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const approvals = useApprovals();
  const titleId = useId();
  const staleId = useId();
  const unpinnedId = useId();
  const listed: ApprovalRecord | undefined = approvals.data?.approvals.find(
    (a) => a.id === approvalId,
  );
  const decide = useMutation({
    mutationFn: (decision: "approve" | "deny") =>
      api.decideApproval({ approval_id: approvalId, decision }),
    onSuccess: async (_, decision) => {
      onDecision?.(decision);
      await refreshAgents(client);
      if (action === "memory.propose") await client.invalidateQueries({ queryKey: ["memory"] });
      await client.invalidateQueries({ queryKey: ["notes"] });
      await client.invalidateQueries({ queryKey: ["board"] });
    },
    onError: async (e) => {
      toast(toApiError(e).message);
      await refreshAgents(client); // the card may now show that its target changed
    },
  });
  const seed = listedApproval ?? listed;
  const { approval, ready, preview, failed, retry } = useApprovalPreview(
    approvalId,
    action === "memory.propose" || (seed?.status === "pending" && seed.summary != null),
  );
  const record = action === "memory.propose" ? (approval ?? listedApproval ?? listed) : seed;
  const pending = record?.status === "pending";
  // A request with a summary can describe itself; what it changes is read for this card alone.
  const described = record?.summary != null;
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

  if (!record)
    return failed ? (
      <PreviewWait failed={failed} retry={retry} />
    ) : (
      <p className="muted sm">Loading the request.</p>
    );
  const summary = record.summary ?? action;
  if (!pending) {
    const verb = record.status === "approved" ? "approved" : "denied";
    return (
      <p className="q-record" ref={line} tabIndex={-1}>
        {CHECK}
        <span>
          You {verb} “<bdi>{reveal(summary)}</bdi>”{timeOf(record.decided_at)}
        </span>
      </p>
    );
  }
  const blocked = described && (!ready || preview?.can_apply === false);
  const why = [preview?.stale && staleId, isUnpinpointed(preview) && unpinnedId]
    .filter(Boolean)
    .join(" ");
  return (
    <section className="ap-card" aria-labelledby={titleId}>
      <div className="q-head">
        <b id={titleId}>
          <bdi>{described ? reveal(sentence(summary)) : `Allow ${action}`}</bdi>?
        </b>
        <span className="q-tag">Needs your OK</span>
      </div>
      {record.tainted && (
        <p className="muted sm">Influenced by untrusted web content, so it always asks.</p>
      )}
      {preview ? (
        <>
          {preview.target && (
            <p className="ap-target">
              <bdi>{reveal(preview.target)}</bdi>
            </p>
          )}
          <StaleNote preview={preview} id={staleId} />
          <UnpinpointedNote preview={preview} tainted={record.tainted} id={unpinnedId} />
          <ChangeView preview={preview} />
        </>
      ) : described && !ready ? (
        <PreviewWait failed={failed} retry={retry} />
      ) : (
        <pre className="step-detail">{reveal(JSON.stringify(record.input, null, 2))}</pre>
      )}
      <div className="row-acts">
        <button
          type="button"
          className="btn primary"
          disabled={decide.isPending || blocked}
          aria-describedby={why || undefined}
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
