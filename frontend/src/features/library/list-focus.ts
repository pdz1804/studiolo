/** Focus bookkeeping for the note list, so keyboard users are never dropped onto <body>. */

const ROW = ".note-list .note-row";

/** The id of the row after (or else before) the open note, read before the list changes. */
export function neighbourNoteId(currentId: string): string | undefined {
  const rows = [...document.querySelectorAll<HTMLElement>(ROW)];
  const index = rows.findIndex((row) => row.dataset.noteId === currentId);
  if (index < 0) return undefined;
  return (rows[index + 1] ?? rows[index - 1])?.dataset.noteId;
}

const byId = (noteId: string) =>
  document.querySelector<HTMLElement>(`${ROW}[data-note-id="${CSS.escape(noteId)}"]`);

/**
 * Focus the row for `noteId`, or the list heading when the list is empty. The removed note's row
 * may still be on screen for a few frames while the list refetches, so wait (about a second at
 * most) until it is gone before moving focus.
 */
export function focusNoteRow(noteId: string | undefined, removedId: string): void {
  let frames = 0;
  const step = () => {
    frames += 1;
    if (byId(removedId) && frames < 60) {
      requestAnimationFrame(step);
      return;
    }
    const row = noteId ? byId(noteId) : null;
    (row ?? document.querySelector<HTMLElement>("[data-list-heading]"))?.focus();
  };
  requestAnimationFrame(step);
}
