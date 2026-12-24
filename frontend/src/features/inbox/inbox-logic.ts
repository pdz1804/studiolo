import type { ReviewItem } from "../../api/actions";

/** The draft that follows (or else precedes) the current one, so keyboard work never stalls. */
export function neighbourDraftId(
  items: readonly Pick<ReviewItem, "id">[],
  currentId: string,
): string | undefined {
  const index = items.findIndex((item) => item.id === currentId);
  if (index < 0) return undefined;
  return (items[index + 1] ?? items[index - 1])?.id;
}

/** Trim, drop blanks and duplicates, keeping the owner's order; one to three questions. */
export function cleanQuestions(values: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    const question = value.trim();
    if (question) seen.add(question);
  }
  return [...seen].slice(0, 3);
}

/** Focus the draft's row in the list once it is rendered. */
export function focusDraftRow(id: string): void {
  let frames = 0;
  const step = () => {
    const rows = document.querySelectorAll<HTMLElement>(".note-list .note-row[data-draft-id]");
    for (const row of rows) {
      if (row.dataset.draftId === id) {
        row.focus();
        return;
      }
    }
    frames += 1;
    if (frames < 60) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
