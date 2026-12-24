/** True when a key press belongs to a field or a waiting dialog, not a surface shortcut. */
export function isShortcutBlocked(target: EventTarget | null): boolean {
  if (document.querySelector("dialog[open], [role='dialog']")) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const editable = target.closest("[contenteditable]");
  if (editable && editable.getAttribute("contenteditable") !== "false") return true;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  return target.closest("dialog[open], [role='dialog']") !== null;
}
