import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api, type RecallItem } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDate } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { isShortcutBlocked } from "../../ui/shortcuts";
import { Tag, untrustedLabel } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { GRADES, type GradeOption, previewLabel, promptsOf } from "./recall-logic";
import "./recall.css";

const DUE_KEY = ["recall", "due"] as const;

function SessionCard({ item, onGraded }: { item: RecallItem; onGraded: (id: string) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [revealed, setRevealed] = useState(false);
  const note = useQuery({
    queryKey: ["note", item.note_id],
    queryFn: () => api.note(item.note_id),
    enabled: revealed,
  });
  const grade = useMutation({
    mutationFn: (value: GradeOption["grade"]) =>
      api.gradeRecall({ note_id: item.note_id, grade: value }),
    onSuccess: async (next) => {
      toast(`Next review on ${formatDate(next.due_on)}`);
      onGraded(item.note_id);
      await client.invalidateQueries({ queryKey: ["recall"] });
    },
    onError: (error) => toast(toApiError(error).message),
  });

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (isShortcutBlocked(event.target)) return;
      if (!revealed) {
        if (event.key === " " || event.key === "Spacebar") {
          event.preventDefault();
          setRevealed(true);
        }
        return;
      }
      const chosen = GRADES.find((option) => option.key === event.key);
      if (!chosen || grade.isPending) return;
      event.preventDefault();
      grade.mutate(chosen.grade);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [revealed, grade.isPending, grade.mutate]);

  const prompts = promptsOf(item.questions, item.title).filter(
    (prompt) => prompt !== item.title.trim(),
  );

  return (
    <section className="recall-card" aria-labelledby="recall-note-title">
      <header className="recall-head">
        {(item.tainted || item.reps > 0) && (
          <div className="recall-meta">
            {item.reps > 0 && (
              <Tag>{`${item.reps} ${item.reps === 1 ? "review" : "reviews"} done`}</Tag>
            )}
            {item.tainted && <Tag kind="web">{untrustedLabel(item.writer, true)}</Tag>}
          </div>
        )}
        <h2 className="recall-title" id="recall-note-title">
          {item.title}
        </h2>
        {prompts.map((prompt) => (
          <p key={prompt} className="recall-question">
            {prompt}
          </p>
        ))}
      </header>
      {!revealed ? (
        <div className="recall-reveal">
          <p className="muted">Say it in your head first.</p>
          <button
            type="button"
            className="btn primary"
            aria-keyshortcuts="Space"
            onClick={() => setRevealed(true)}
          >
            Show the note
            <span className="recall-key" aria-hidden="true">
              Space
            </span>
          </button>
        </div>
      ) : (
        <>
          <div className="recall-answer">
            {note.isPending && <p className="muted">Loading note</p>}
            {note.isError && (
              <p className="err" role="alert">
                {toApiError(note.error).message}{" "}
                <button className="btn ghost sm" type="button" onClick={() => void note.refetch()}>
                  Retry
                </button>
              </p>
            )}
            {note.data && <Markdown source={note.data.body} className="md recall-body" />}
          </div>
          <fieldset className="recall-grades" aria-label="Grade your recall">
            {GRADES.map((option) => {
              const preview = item.previews.find((p) => p.grade === option.grade);
              return (
                <button
                  key={option.grade}
                  type="button"
                  className="recall-grade"
                  aria-keyshortcuts={option.key}
                  disabled={grade.isPending}
                  onClick={() => grade.mutate(option.grade)}
                >
                  <span className="recall-grade-label">{option.label}</span>
                  <span className="recall-grade-key" aria-hidden="true">
                    {option.key}
                  </span>
                  {preview && (
                    <span className="recall-grade-preview" title={formatDate(preview.due_on)}>
                      {previewLabel(preview)}
                    </span>
                  )}
                </button>
              );
            })}
          </fieldset>
        </>
      )}
    </section>
  );
}

export function RecallPage() {
  const [graded, setGraded] = useState<ReadonlySet<string>>(() => new Set());
  const due = useQuery({ queryKey: DUE_KEY, queryFn: api.dueReviews });
  const remaining = (due.data?.items ?? []).filter((item) => !graded.has(item.note_id));
  const current = remaining[0];
  const markGraded = (id: string) => setGraded((previous) => new Set(previous).add(id));

  return (
    <div className="recall-page">
      <div className="view-h">
        <h1 className="view-title">Recall</h1>
      </div>
      {due.isPending && <p className="muted">Loading notes due for recall</p>}
      {due.isError && (
        <div className="empty" role="alert">
          <b>Could not load the notes due for recall.</b>
          <p>{toApiError(due.error).message}</p>
          <button className="btn sm" type="button" onClick={() => void due.refetch()}>
            Retry
          </button>
        </div>
      )}
      {due.data && !current && (
        <div className="empty">
          <b>No notes are due for recall.</b>
          <p>Notes you keep will come back here when they are ready to review.</p>
          <Link to="/library" search={{}} className="btn sm">
            Open Library
          </Link>
        </div>
      )}
      {current && (
        <>
          <SessionCard key={current.note_id} item={current} onGraded={markGraded} />
          <p className="muted sm recall-foot">
            The grade sets when the note comes back. Nothing is rewritten in the note.
          </p>
        </>
      )}
    </div>
  );
}
