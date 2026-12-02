import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDate } from "../../ui/format";
import { useToast } from "../../ui/toast";
import "./library.css";

const GRADES = [
  { grade: "forgot", label: "Forgot" },
  { grade: "hard", label: "Hard" },
  { grade: "good", label: "Good" },
  { grade: "easy", label: "Easy" },
] as const;

/**
 * Spaced review for one note: when it is next due, and four buttons to say how well it was
 * remembered. Only the owner grades; an agent cannot know. If the schedule cannot be read it says so and offers Retry.
 */
export function RecallBar({ noteId }: { noteId: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["recall", noteId], queryFn: () => api.recall(noteId) });
  const grade = useMutation({
    mutationFn: (value: (typeof GRADES)[number]["grade"]) =>
      api.gradeRecall({ note_id: noteId, grade: value }),
    onSuccess: async (next) => {
      await client.invalidateQueries({ queryKey: ["recall", noteId] });
      toast(`Next review on ${formatDate(next.due_on)}`);
    },
    onError: (e) => toast(toApiError(e).message),
  });
  if (state.isError) {
    return (
      <section className="recall" aria-label="Spaced review">
        <span className="err" role="alert">
          Could not load the review schedule.
        </span>
        <button className="btn sm" type="button" onClick={() => void state.refetch()}>
          Retry
        </button>
      </section>
    );
  }
  if (!state.data) return null;
  return (
    <section className="recall" aria-label="Spaced review">
      <span className="muted sm">
        {state.data.due_on
          ? `Next review ${formatDate(state.data.due_on)}`
          : "Not scheduled yet; it is due now."}{" "}
        How well did you remember it?
      </span>
      <span className="row-acts">
        {GRADES.map((g) => (
          <button
            key={g.grade}
            className="btn sm"
            type="button"
            disabled={grade.isPending}
            onClick={() => grade.mutate(g.grade)}
          >
            {g.label}
          </button>
        ))}
      </span>
    </section>
  );
}
