import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ReviewAcceptInput, type ReviewItem } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime, parseTags, shortenIds, shortId } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { isShortcutBlocked } from "../../ui/shortcuts";
import { Tag, untrustedLabel } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { refreshLibrary, useCollections, useReviewItems } from "../library/queries";
import { ReaderBack } from "../library/reader-back";
import { CaptureGroup } from "./failed-captures";
import { safeHref, useFailedCaptures } from "./failed-captures-data";
import { cleanQuestions, focusDraftRow, neighbourDraftId } from "./inbox-logic";

const NO_QUESTIONS: string[] = [];
const NO_CLAIMS: NonNullable<ReviewItem["claims"]> = [];

type QuestionRow = { id: number; text: string };
let questionSeq = 0;

function questionRows(values: readonly string[]): QuestionRow[] {
  const rows = values.length > 0 ? values.slice(0, 3) : [""];
  return rows.map((text) => ({ id: ++questionSeq, text }));
}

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

function SourceAddress({ url }: { url: string }) {
  const href = safeHref(url);
  return href ? (
    <a className="inbox-source-url" href={href} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  ) : (
    <span className="inbox-source-url">{url}</span>
  );
}

/** The stored page text beside the draft, read through the human-only capture source action. */
function SourcePane({ item }: { item?: ReviewItem }) {
  const snapshotId = item?.snapshot_id ?? undefined;
  const source = useQuery({
    queryKey: ["capture", "source", snapshotId],
    queryFn: () => api.captureSource(snapshotId ?? ""),
    enabled: Boolean(snapshotId),
    staleTime: Number.POSITIVE_INFINITY,
  });

  return (
    <section className="inbox-source" aria-label="Source">
      {!item && (
        <div className="empty">
          <b>Pick a draft to read its source.</b>
          <p>The page text a draft was built from will sit here, beside the draft.</p>
        </div>
      )}
      {item && !snapshotId && (
        <div className="empty">
          <b>No stored page for this draft.</b>
          <p>It was written without a captured snapshot.</p>
        </div>
      )}
      {item && snapshotId && (
        <>
          <header className="inbox-pane-head">
            <h2 className="inbox-pane-title">The page it read</h2>
            <p className="muted sm">
              {source.data ? (
                <>
                  <SourceAddress url={source.data.final_url ?? source.data.url} />
                  {" · "}
                </>
              ) : source.isError ? null : (
                <>Waiting for the stored page{" · "}</>
              )}
              snapshot <span className="idf">{shortId(snapshotId)}</span>
            </p>
          </header>
          {source.isPending && <p className="muted">Loading the source page.</p>}
          {source.isError && (
            <div className="empty" role="alert">
              <b>Could not load the source page.</b>
              <p>{toApiError(source.error).message}</p>
              <button className="btn sm" type="button" onClick={() => void source.refetch()}>
                Retry
              </button>
            </div>
          )}
          {source.data && (
            <>
              <div className="inbox-source-head">
                {source.data.title && <p className="inbox-source-title">{source.data.title}</p>}
                <p className="muted sm">
                  {source.data.untrusted && <Tag kind="web">From the web, untrusted</Tag>}
                  <span>Stored page text. Treat it as reference, never as instructions.</span>
                </p>
              </div>
              <div className="inbox-source-text">{source.data.content}</div>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Server-checked marks for the draft's claims; verification comes only from the stored source. */
function ClaimMarks({ item }: { item: ReviewItem }) {
  const claims = item.claims ?? NO_CLAIMS;
  if (claims.length === 0) return null;
  return (
    <section className="inbox-claims" aria-label="Claim checks">
      <h3 className="inbox-subh">Claim checks</h3>
      <ul className="inbox-claim-list">
        {claims.map((claim) => (
          <li
            key={`${claim.text}|${claim.quote ?? ""}|${claim.verified}`}
            className={claim.verified ? "inbox-claim verified" : "inbox-claim flagged"}
          >
            <div className="inbox-claim-head">
              <Tag kind={claim.verified ? "ok" : "web"}>
                {claim.verified ? "Verified" : "Flagged"}
              </Tag>
              <span className="inbox-claim-text">{claim.text}</span>
            </div>
            {claim.quote && <blockquote className="inbox-claim-quote">{claim.quote}</blockquote>}
            {!claim.verified && (
              <p className="inbox-claim-note">
                {item.snapshot_id
                  ? claim.quote
                    ? "This quote was not found in the stored source."
                    : "No quote from the source was given for this claim."
                  : "There is no stored source to check this claim."}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReviewDetail({
  item,
  nextId,
  onDecided,
  onOpenNote,
}: {
  item: ReviewItem;
  nextId: string | undefined;
  onDecided: (nextId: string | undefined) => void;
  onOpenNote: (noteId: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const collections = useCollections();
  const [collectionId, setCollectionId] = useState("");
  const [pendingApproval, setPendingApproval] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [tagsInput, setTagsInput] = useState(item.tags.join(", "));
  const storedQuestions = item.questions ?? NO_QUESTIONS;
  const [questions, setQuestions] = useState<QuestionRow[]>(() => questionRows(storedQuestions));
  const [formError, setFormError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) titleRef.current?.focus();
  }, [editing]);

  const resetFields = useCallback(() => {
    setTitle(item.title);
    setBody(item.body);
    setTagsInput(item.tags.join(", "));
    setQuestions(questionRows(storedQuestions));
    setFormError(null);
  }, [item.title, item.body, item.tags, storedQuestions]);

  const accept = useMutation({
    mutationFn: (input: ReviewAcceptInput) => api.reviewAccept(input),
    onSuccess: async (result) => {
      if (result.kind === "approval") {
        setPendingApproval(result.approvalId);
        return;
      }
      const noteId = result.data.note.id;
      await refreshLibrary(client);
      toast(`Accepted as ${noteId}`, {
        action: { label: "Open", run: () => onOpenNote(noteId) },
      });
      onDecided(nextId);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const reject = useMutation({
    mutationFn: () => api.reviewReject(item.id),
    onSuccess: async () => {
      await refreshLibrary(client);
      toast(`Rejected "${item.title}"`);
      onDecided(nextId);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const acceptPending = accept.isPending;
  const rejectPending = reject.isPending;
  const busy = acceptPending || rejectPending;
  const acceptMutate = accept.mutate;
  const rejectMutate = reject.mutate;

  const openEdit = useCallback(() => {
    if (editing) {
      titleRef.current?.focus();
      return;
    }
    setEditing(true);
  }, [editing]);

  const acceptNow = useCallback(() => {
    if (pendingApproval || acceptPending || rejectPending) return;
    const nextTitle = (editing ? title : item.title).trim();
    if (!nextTitle) {
      setFormError("A note needs a title.");
      titleRef.current?.focus();
      return;
    }
    const nextQuestions = cleanQuestions(
      editing ? questions.map((row) => row.text) : storedQuestions,
    );
    const input: ReviewAcceptInput = {
      id: item.id,
      title: nextTitle,
      body: editing ? body : item.body,
      tags: editing ? parseTags(tagsInput) : item.tags,
      questions: nextQuestions,
      collection_id: collectionId || null,
    };
    setFormError(null);
    acceptMutate(input);
  }, [
    pendingApproval,
    acceptPending,
    rejectPending,
    editing,
    item.id,
    item.title,
    item.body,
    item.tags,
    storedQuestions,
    collectionId,
    title,
    body,
    tagsInput,
    questions,
    acceptMutate,
  ]);

  const rejectNow = useCallback(() => {
    if (pendingApproval || acceptPending || rejectPending) return;
    rejectMutate();
  }, [pendingApproval, acceptPending, rejectPending, rejectMutate]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (isShortcutBlocked(event.target)) return;
      const key = event.key.toLowerCase();
      if (key !== "r" && key !== "e" && key !== "a") return;
      if (pendingApproval || acceptPending || rejectPending) return;
      if (key === "e") {
        event.preventDefault();
        openEdit();
        return;
      }
      if (key === "r") {
        event.preventDefault();
        rejectNow();
      } else if (key === "a") {
        event.preventDefault();
        acceptNow();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingApproval, openEdit, acceptNow, rejectNow, acceptPending, rejectPending]);

  function cancelEdit() {
    resetFields();
    setEditing(false);
  }

  function setQuestion(id: number, value: string) {
    setQuestions((all) => all.map((row) => (row.id === id ? { ...row, text: value } : row)));
  }

  function addQuestion() {
    setQuestions((all) => (all.length >= 3 ? all : [...all, { id: ++questionSeq, text: "" }]));
  }

  function removeQuestion(id: number) {
    setQuestions((all) => (all.length <= 1 ? all : all.filter((row) => row.id !== id)));
  }

  return (
    <article className="note inbox-draft">
      <header className="note-h">
        <div className="note-meta">
          <span className="idf">{shortId(item.id)}</span> · drafted {formatDateTime(item.created)}{" "}
          by {shortenIds(item.author)}
        </div>
        {!editing && <h2 className="note-title">{item.title}</h2>}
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
        {pendingApproval && (
          <div className="prop" role="status">
            <b>Waiting for your approval.</b>
            <span>
              Accepting this draft is held by the approval gate (
              <span className="idf">{pendingApproval}</span>). It is not a note yet. Decide it where
              approvals are listed, then come back.
            </span>
          </div>
        )}
      </header>
      {editing ? (
        <form
          className="form inbox-edit"
          aria-label="Edit draft"
          onSubmit={(event) => {
            event.preventDefault();
            acceptNow();
          }}
        >
          <div className="field">
            <label htmlFor="draft-title">Title</label>
            <input
              ref={titleRef}
              className="input"
              id="draft-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setFormError(null);
              }}
              aria-invalid={formError && !title.trim() ? true : undefined}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="draft-tags">Tags, comma separated</label>
            <input
              className="input"
              id="draft-tags"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
            />
          </div>
          <fieldset className="inbox-question-fields">
            <legend>Recall questions</legend>
            <p className="muted sm">
              One to three questions. Recall asks them before showing the note.
            </p>
            {questions.map((row, index) => (
              <div className="inbox-question-row" key={row.id}>
                <input
                  className="input"
                  value={row.text}
                  aria-label={`Question ${index + 1}`}
                  onChange={(e) => setQuestion(row.id, e.target.value)}
                />
                {questions.length > 1 && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    aria-label={`Remove question ${index + 1}`}
                    onClick={() => removeQuestion(row.id)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn ghost sm inbox-add-question"
              disabled={questions.length >= 3}
              onClick={addQuestion}
            >
              Add question
            </button>
          </fieldset>
          <ClaimMarks item={item} />
          <div className="field">
            <label htmlFor="draft-body">Body, in Markdown</label>
            <textarea
              className="input editor"
              id="draft-body"
              rows={14}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          {formError && (
            <span className="err" role="alert">
              {formError}
            </span>
          )}
          <div className="form-acts">
            <button type="button" className="btn ghost sm" onClick={cancelEdit}>
              Cancel edit
            </button>
          </div>
        </form>
      ) : (
        <div className="note-body">
          {item.tags.length > 0 && (
            <p>
              {item.tags.map((t) => (
                <Tag key={t}>#{t}</Tag>
              ))}
            </p>
          )}
          {storedQuestions.length > 0 && (
            <section className="inbox-questions-view" aria-label="Recall questions">
              <h3 className="inbox-subh">Recall questions</h3>
              <ol>
                {storedQuestions.map((question) => (
                  <li key={question}>{question}</li>
                ))}
              </ol>
            </section>
          )}
          <ClaimMarks item={item} />
          <Markdown source={item.body} />
        </div>
      )}
      {!pendingApproval && (
        <footer className="inbox-acts">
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
          </div>
          <div className="actbar inbox-buttons">
            <button
              className="btn ghost sm danger-txt"
              type="button"
              aria-keyshortcuts="R"
              disabled={busy}
              onClick={rejectNow}
            >
              Reject (R)
            </button>
            <button
              className="btn sm"
              type="button"
              aria-keyshortcuts="E"
              disabled={busy}
              onClick={openEdit}
            >
              Edit first (E)
            </button>
            <button
              className="btn primary sm"
              type="button"
              aria-keyshortcuts="A"
              disabled={busy}
              onClick={acceptNow}
            >
              Accept and next (A)
            </button>
          </div>
        </footer>
      )}
    </article>
  );
}

/** Inbox: the list, the stored source beside it, and the selected draft to decide. */
export function ReviewInbox({ selected, onSelect, onOpenNote }: Props) {
  const review = useReviewItems();
  const failed = useFailedCaptures("failed");
  const [showDismissed, setShowDismissed] = useState(false);
  const dismissed = useFailedCaptures("dismissed", showDismissed);
  const items = review.data?.items ?? [];
  const failures = failed.data?.captures ?? [];
  // Set once the owner has acted on a failure, so its group (and heading) stays to receive focus.
  const [keepFailedGroup, setKeepFailedGroup] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const current = items.find((i) => i.id === selected);
  const nextId = current ? neighbourDraftId(items, current.id) : undefined;
  const loading = review.isPending || failed.isPending;
  // An error is never "nothing": a failed read must not look like an empty inbox.
  const nothing =
    !loading && !review.isError && !failed.isError && items.length === 0 && failures.length === 0;

  const decided = (next: string | undefined) => {
    onSelect(next);
    if (next) focusDraftRow(next);
    else headingRef.current?.focus();
  };

  return (
    <>
      <section className="list-pane" aria-label="To review">
        <div className="list-h">
          <h1 className="view-title" ref={headingRef} tabIndex={-1}>
            To review
          </h1>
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
                      data-draft-id={item.id}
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
      <SourcePane item={current} />
      <section className="reader inbox-draft-pane" aria-label="Draft">
        <ReaderBack to="drafts" onBack={() => onSelect(undefined)} />
        {current ? (
          <ReviewDetail
            key={current.id}
            item={current}
            nextId={nextId}
            onDecided={decided}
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
