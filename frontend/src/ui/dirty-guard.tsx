import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

/**
 * Ask before throwing away unsaved form edits: router navigation shows `DiscardPrompt`, closing
 * the browser tab gets the native prompt. Call `allowLeave()` right before leaving on purpose
 * (after a save, or a chosen discard) so the guard does not re-arm.
 */
export function useDirtyGuard(dirty: boolean) {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const leavingRef = useRef(false);
  const unsaved = useCallback(() => dirtyRef.current && !leavingRef.current, []);
  const blocker = useBlocker({ shouldBlockFn: unsaved, withResolver: true });

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!unsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  return {
    blocked: blocker.status === "blocked",
    allowLeave: () => {
      leavingRef.current = true;
    },
    discard: () => {
      leavingRef.current = true;
      blocker.proceed?.();
    },
    keepEditing: () => blocker.reset?.(),
  };
}

type Guard = ReturnType<typeof useDirtyGuard>;

/** The "Discard changes?" bar shown while a navigation is held back. */
export function DiscardPrompt({ guard }: { guard: Guard }) {
  if (!guard.blocked) return null;
  return (
    <div className="confirm" role="alertdialog" aria-label="Discard changes?">
      <span>
        <b>Discard changes?</b> You have edits that are not saved.
      </span>
      <button className="btn danger sm" type="button" onClick={guard.discard}>
        Discard changes
      </button>
      <button className="btn sm" type="button" onClick={guard.keepEditing}>
        Keep editing
      </button>
    </div>
  );
}
