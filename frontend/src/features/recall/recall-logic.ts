import type { RecallPreview } from "../../api/actions";

export const GRADES = [
  { grade: "forgot", label: "Forgot", key: "1" },
  { grade: "hard", label: "Hard", key: "2" },
  { grade: "good", label: "Good", key: "3" },
  { grade: "easy", label: "Easy", key: "4" },
] as const;

export type GradeOption = (typeof GRADES)[number];

/** "tomorrow" or "in N days" from the backend's next-schedule preview. */
export function previewLabel(preview: Pick<RecallPreview, "interval_days">): string {
  return preview.interval_days <= 1 ? "tomorrow" : `in ${preview.interval_days} days`;
}

/** The note's stored questions, or its title when it has none. */
export function promptsOf(questions: readonly string[], title: string): string[] {
  const prompts = questions.map((question) => question.trim()).filter(Boolean);
  return prompts.length > 0 ? prompts : [title];
}

/** True when a key press belongs to a field or a waiting dialog, not the session. */
export function isShortcutBlocked(target: EventTarget | null): boolean {
  if (document.querySelector("dialog[open], [role='dialog']")) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const editable = target.closest("[contenteditable]");
  if (editable && editable.getAttribute("contenteditable") !== "false") return true;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  return target.closest("dialog[open], [role='dialog']") !== null;
}
