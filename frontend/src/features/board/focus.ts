// Focus bookkeeping for card and row removal, so keyboard users are never dropped onto <body>.

const byId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(id)}"]`);

/** The id of the card or row after (else before) `id`, read before the board changes. */
export function neighbourTaskId(id: string): string | undefined {
  const self = byId(id);
  const siblings = [...(self?.parentElement?.children ?? [])].filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.dataset.taskId !== undefined,
  );
  const at = siblings.findIndex((el) => el.dataset.taskId === id);
  if (at < 0) return undefined;
  return (siblings[at + 1] ?? siblings[at - 1])?.dataset.taskId;
}

/**
 * Focus the neighbour button (or link), or the Board heading when there is none. The removed
 * element may stay on screen for a few frames while the board refetches, so wait for it to go.
 */
export function focusAfterRemoval(neighbour: string | undefined, removedId: string): void {
  let frames = 0;
  const step = () => {
    frames += 1;
    if (byId(removedId) && frames < 60) {
      requestAnimationFrame(step);
      return;
    }
    const next = neighbour ? byId(neighbour) : null;
    const target = next?.querySelector<HTMLElement>(".card-open, .lnk");
    (target ?? document.querySelector<HTMLElement>("[data-board-heading]"))?.focus();
  };
  requestAnimationFrame(step);
}
