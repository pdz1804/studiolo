import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type ReviewItem } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime, shortenIds, shortId } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { Tag, untrustedLabel } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { refreshLibrary, useCollections, useReviewItems } from "../library/queries";
import { ReaderBack } from "../library/reader-back";
import { CaptureGroup } from "./failed-captures";
import { useFailedCaptures } from "./failed-captures-data";

type Props = {
  selected?: string;
  onSelect: (id: string | undefined) => void;
  onOpenNote: (noteId: string) => void;
};

/** The agent run that produced a draft, looked up honestly rather than assumed. */
function RunLine({ runId }: { runId: string }) {
  const run = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId) });
  if (run.isPending) return <span className="muted sm">Run {shortId(runId)}, loading</span>;
  if (run.isError) return <span className="muted sm">Run {shortId(runId)}</span>;
  const r = run.data;
  return (
    <span className="muted sm">
      Run <span className="idf">{shortId(r.id)}</span> {r.status}
      {r.agent_id ? ` · ${shortenIds(r.agent_id)}` : ""} · {r.steps}{" "}
      {r.steps === 1 ? "step" : "steps"} · {formatDateTime(r.started_at)}
    </span>
  );
}

function ReviewDetail({
  item,
  onDone,
  onOpenNote,
}: {
  item: ReviewItem;
  onDone: () => void;
  onOpenNote: (noteId: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const collections = useCollections();
  const [collectionId, setCollectionId] = useState("");
  const [pendingApproval, setPendingApproval] = useState<string | null>(null);

  const accept = useMutation({
    mutationFn: () => api.reviewAccept({ id: item.id, collection_id: collectionId || null }),
    onSuccess: async (result) => {
      if (result.kind === "approval") {
        setPendingApproval(result.approvalId);
        return;
      }
      await refreshLibrary(client);
      toast(`Accepted as ${result.data.note.id}`);
      onOpenNote(result.data.note.id);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const reject = useMutation({
    mutationFn: () => api.reviewReject(item.id),
    onSuccess: async () => {
      await refreshLibrary(client);
      toast(`Rejected "${item.title}"`);
      onDone();
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <article className="note">
      <header className="note-h">
        <div className="note-meta">
          <span className="idf">{shortId(item.id)}</span> · drafted {formatDateTime(item.created)}{" "}
          by {shortenIds(item.author)}
        </div>
        <h2 className="note-title">{item.title}</h2>
        {item.tainted && (
          <div className="draft-bar">
            <Tag kind="web">{untrustedLabel(item.writer, true)}</Tag>
            <span>Read it before accepting. Nothing here is a note until you accept it.</span>
          </div>
        )}
        <p className="muted sm">
          {item.source_url ? <>Source: {item.source_url}</> : "No source page"}
          {item.snapshot_id && (
            <>
              {" "}
              · snapshot <span className="idf">{item.snapshot_id}</span>
            </>
          )}
        </p>
        {item.run_id ? (
          <RunLine runId={item.run_id} />
        ) : (
          <span className="muted sm">No agent run recorded</span>
        )}
        {pendingApproval ? (
          <div className="prop" role="status">
            <b>Waiting for your approval.</b>
            <span>
              Accepting this draft is held by the approval gate (
              <span className="idf">{pendingApproval}</span>). It is not a note yet. Decide it where
              approvals are listed, then come back.
            </span>
          </div>
        ) : (
          <div className="actbar">
            <label className="sr" htmlFor="accept-col">
              File into collection
            </label>
            <select
              id="accept-col"
              className="input accept-col"
              value={collectionId}
              onChange={(e) => setCollectionId(e.target.value)}
            >
              <option value="">Unfiled</option>
              {(collections.data?.collections ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              className="btn primary sm"
              type="button"
              disabled={accept.isPending}
              onClick={() => accept.mutate()}
            >
              Accept note
            </button>
            <button
              className="btn ghost sm danger-txt"
              type="button"
              disabled={reject.isPending}
              onClick={() => reject.mutate()}
            >
              Reject
            </button>
          </div>
        )}
      </header>
      <div className="note-body">
        {item.tags.length > 0 && (
          <p>
            {item.tags.map((t) => (
              <Tag key={t}>#{t}</Tag>
            ))}
          </p>
        )}
        <Markdown source={item.body} />
      </div>
    </article>
  );
}

/** To review: drafts to check, then captures that did not work, and the selected draft beside. */
export function ReviewInbox({ selected, onSelect, onOpenNote }: Props) {
  const review = useReviewItems();
  const failed = useFailedCaptures("failed");
  const [showDismissed, setShowDismissed] = useState(false);
  const dismissed = useFailedCaptures("dismissed", showDismissed);
  const items = review.data?.items ?? [];
  const failures = failed.data?.captures ?? [];
  // Set once the owner has acted on a failure, so its group (and heading) stays to receive focus.
  const [keepFailedGroup, setKeepFailedGroup] = useState(false);
  const current = items.find((i) => i.id === selected);
  const loading = review.isPending || failed.isPending;
  // An error is never "nothing": a failed read must not look like an empty inbox.
  const nothing =
    !loading && !review.isError && !failed.isError && items.length === 0 && failures.length === 0;

  return (
    <>
      <section className="list-pane" aria-label="To review">
        <div className="list-h">
          <h1 className="view-title">To review</h1>
          <p className="muted sm">
            Drafts waiting for you, and captures that did not work. Capture a link and the draft
            lands here.
          </p>
        </div>
        {review.isError && (
          <p className="err" role="alert">
            {toApiError(review.error).message}
          </p>
        )}
        {failed.isError && (
          <p className="err" role="alert">
            {toApiError(failed.error).message}
          </p>
        )}
        {loading && <p className="muted">Loading</p>}
        {nothing && (
          <div className="empty">
            <b>Nothing to review.</b>
            <p>
              Paste a link in Capture at the top. The page is fetched, an agent drafts a note from
              it, and the draft waits here until you accept it.
            </p>
          </div>
        )}
        {!loading && !nothing && (
          <section className="review-group" aria-labelledby="drafts-h">
            <h2 className="review-group-h" id="drafts-h">
              Drafts to check <span className="count">{items.length}</span>
            </h2>
            {items.length === 0 ? (
              <p className="muted sm">No drafts are waiting.</p>
            ) : (
              <ul className="note-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="note-row"
                      aria-current={item.id === selected}
                      onClick={() => onSelect(item.id)}
                    >
                      <span className="nr-top">
                        <span className="idf">{shortId(item.id)}</span>
                        <Tag kind="draft">Draft</Tag>
                        {item.tainted && <Tag kind="web">{untrustedLabel(item.writer)}</Tag>}
                        <span className="muted sm nr-date">{formatDateTime(item.created)}</span>
                      </span>
                      <span className="nr-title">{item.title}</span>
                      <span className="nr-meta">
                        {item.run_id ? `Run ${shortId(item.run_id)}` : "No run"}
                        {item.source_url ? ` · ${item.source_url}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {(failures.length > 0 || keepFailedGroup) && (
          <div onClickCapture={() => setKeepFailedGroup(true)}>
            <CaptureGroup
              id="failed"
              title="Captures that didn't work"
              captures={failures}
              empty="No failed captures."
            />
          </div>
        )}
        {!loading && (
          <button
            type="button"
            className="btn ghost sm fail-more"
            aria-pressed={showDismissed}
            onClick={() => setShowDismissed((on) => !on)}
          >
            {showDismissed ? "Hide dismissed" : "Show dismissed"}
          </button>
        )}
        {showDismissed && (
          <CaptureGroup
            id="dismissed"
            title="Dismissed captures"
            captures={dismissed.data?.captures ?? []}
            empty="Nothing dismissed."
            showCount={false}
          />
        )}
      </section>
      <section className="reader" aria-label="Draft">
        <ReaderBack to="drafts" onBack={() => onSelect(undefined)} />
        {current ? (
          <ReviewDetail
            key={current.id}
            item={current}
            onDone={() => onSelect(undefined)}
            onOpenNote={onOpenNote}
          />
        ) : (
          <div className="empty">
            <b>Pick a draft to read it.</b>
            <p>
              You see the whole draft, where it came from and which run wrote it, before you decide.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
