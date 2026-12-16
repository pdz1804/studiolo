import { useId } from "react";
import type { TaskProposal } from "../../api/actions";
import { shortenIds } from "../../ui/format";
import {
  ChangeView,
  isUnpinpointed,
  PreviewWait,
  StaleNote,
  UnpinpointedNote,
} from "../approvals/change-view";
import { useApprovalPreview } from "../approvals/use-approval-preview";
import { reveal, spell } from "../approvals/visible-text";
import { useDecideProposal } from "./use-task-mutations";

/** "agent:board-keeper" reads as "@board-keeper"; a run id is shortened like everywhere else. */
export function proposerName(actor: string): string {
  return actor.startsWith("agent:") ? `@${shortenIds(actor.slice(6))}` : shortenIds(actor);
}

type LineProps = {
  proposal: TaskProposal;
  /** Open the task the proposal is about (hidden when the panel for it is already open). */
  onOpen?: (taskId: string) => void;
};

/** One request from an agent with Approve and Reject. Nothing changes until the owner decides. */
export function ProposalLine({ proposal, onOpen }: LineProps) {
  const decide = useDecideProposal();
  const act = (decision: "approve" | "deny") =>
    decide.mutate({ approvalId: proposal.approval_id, decision, summary: proposal.summary });
  const { ready, preview, tainted, failed, retry } = useApprovalPreview(proposal.approval_id);
  const blocked = !ready || preview?.can_apply === false;
  const unpinnedId = useId();
  const staleId = useId();
  const why = [preview?.stale && staleId, isUnpinpointed(preview) && unpinnedId]
    .filter(Boolean)
    .join(" ");
  return (
    <li className="prop-line">
      <div className="prop-text">
        <b>Agent</b> wants to <bdi>{reveal(proposal.summary)}</bdi>.{" "}
        <span className="muted sm">
          Asked by {proposerName(proposal.actor)}. Nothing changes until you decide.
        </span>
        {!ready && <PreviewWait failed={failed} retry={retry} />}
        {preview && <StaleNote preview={preview} id={staleId} />}
        <UnpinpointedNote preview={preview} tainted={tainted} id={unpinnedId} />
        {preview && (
          <details className="prop-changes">
            <summary>What changes</summary>
            <ChangeView preview={preview} />
          </details>
        )}
      </div>
      <span className="row-acts">
        <button
          className="btn primary sm"
          type="button"
          disabled={decide.isPending || blocked}
          aria-label={`Approve: ${spell(proposal.summary)}`}
          aria-describedby={why || undefined}
          onClick={() => act("approve")}
        >
          Approve
        </button>
        <button
          className="btn ghost sm"
          type="button"
          disabled={decide.isPending}
          aria-label={`Reject: ${spell(proposal.summary)}`}
          onClick={() => act("deny")}
        >
          Reject
        </button>
        {onOpen && proposal.task_id && (
          <button
            className="btn ghost sm"
            type="button"
            onClick={() => proposal.task_id && onOpen(proposal.task_id)}
          >
            Details
          </button>
        )}
      </span>
    </li>
  );
}

/** The red-pen strip at the top of the board: everything agents are waiting on you for. */
export function ProposalStrip({
  proposals,
  onOpen,
}: {
  proposals: TaskProposal[];
  onOpen: (taskId: string) => void;
}) {
  if (proposals.length === 0) return null;
  return (
    <section className="prop-strip" aria-label="Agent proposals">
      <ul>
        {proposals.map((p) => (
          <ProposalLine key={p.approval_id} proposal={p} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
