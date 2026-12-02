import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

type Blocker = { status: string; proceed?: () => void; reset?: () => void };

/**
 * The unsaved-changes guard shared by every editor. While `dirty` is true any way out (list, rail,
 * palette, tabs, route change, Cancel) asks first, and closing or reloading the browser tab gets
 * the native prompt (the router's memory history has no `beforeunload` of its own).
 *
 * `allowLeaving()` is for the moment the owner chose to go (saved, discarded, reloaded): later
 * renders must not re-arm the guard.
 */
export function useUnsavedGuard(dirty: boolean) {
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

  const allowLeaving = useCallback(() => {
    leavingRef.current = true;
  }, []);
  return { blocker, allowLeaving };
}

/** The in-app "Discard changes?" question shown while the guard holds a navigation. */
export function DiscardPrompt({ blocker, onDiscard }: { blocker: Blocker; onDiscard: () => void }) {
  if (blocker.status !== "blocked") return null;
  return (
    <div className="confirm" role="alertdialog" aria-label="Discard changes?">
      <span>
        <b>Discard changes?</b> You have edits that are not saved.
      </span>
      <button
        className="btn danger sm"
        type="button"
        onClick={() => {
          onDiscard();
          blocker.proceed?.();
        }}
      >
        Discard changes
      </button>
      <button className="btn sm" type="button" onClick={() => blocker.reset?.()}>
        Keep editing
      </button>
    </div>
  );
}

type ConflictProps = {
  /** Why the save was refused, in the editor's own words. */
  message: string;
  /** Label of the button that keeps the owner's text as a new item ("Save as a new note"). */
  saveAsNewLabel: string;
  savingAsNew: boolean;
  onCopy: () => void;
  onSaveAsNew: () => void;
  onReload: () => void;
};

/** What to do when a save lost a race: keep my text (copy or as new) or load the newer version. */
export function ConflictNotice({
  message,
  saveAsNewLabel,
  savingAsNew,
  onCopy,
  onSaveAsNew,
  onReload,
}: ConflictProps) {
  return (
    <div className="confirm" role="alert">
      <span>{message}</span>
      <button className="btn sm" type="button" onClick={onCopy}>
        Copy my text
      </button>
      <button className="btn sm" type="button" disabled={savingAsNew} onClick={onSaveAsNew}>
        {saveAsNewLabel}
      </button>
      <button className="btn sm" type="button" onClick={onReload}>
        Reload latest
      </button>
    </div>
  );
}
