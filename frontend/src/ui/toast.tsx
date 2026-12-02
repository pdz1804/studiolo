import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export const UNDO_MS = 8000;
const PLAIN_MS = 4500;
const MAX_PLAIN = 2;
const MAX_UNDO = 4;

type ToastAction = { label: string; run: () => void };
type Toast = {
  id: number;
  message: string;
  undo?: () => void;
  action?: ToastAction;
};
export type NotifyOptions = {
  /** Offers an 8 s Undo. A toast with Undo is never replaced by a plain one. */
  undo?: () => void;
  /** A follow-up button such as "Open". Does not make the toast sticky. */
  action?: ToastAction;
};
type Notify = (message: string, options?: NotifyOptions) => void;

const ToastContext = createContext<Notify | null>(null);

export function useToast(): Notify {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error("useToast needs a ToastProvider");
  return notify;
}

/** True when a key press is going to a field where Ctrl+Z means "undo typing". */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** One visible toast. Its timer pauses while the pointer or keyboard focus is inside it. */
function ToastItem({
  toast,
  duration,
  onClose,
}: {
  toast: Toast;
  duration: number;
  onClose: (id: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(duration);

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(() => onClose(toast.id), Math.max(remaining.current, 0));
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - started;
    };
  }, [paused, onClose, toast.id]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pointer hover only pauses the timer
    <div
      className="toast"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <span>{toast.message}</span>
      {toast.undo && (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            onClose(toast.id);
            toast.undo?.();
          }}
        >
          Undo
        </button>
      )}
      {toast.action && (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            onClose(toast.id);
            toast.action?.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        className="icon-btn toast-x"
        aria-label="Dismiss"
        onClick={() => onClose(toast.id)}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.6" fill="none" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Toasts queue: Undo toasts are kept until they expire or are used (plain toasts stack under them
 * and never push them out). Only the message text of the newest toast sits in the live region;
 * the buttons live outside it so a screen reader does not re-read them.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [undoable, setUndoable] = useState<Toast[]>([]);
  const [plain, setPlain] = useState<Toast[]>([]);
  const [announced, setAnnounced] = useState("");
  const counter = useRef(0);
  const undoRef = useRef<Toast[]>([]);
  undoRef.current = undoable;

  const close = useCallback((id: number) => {
    setUndoable((all) => all.filter((t) => t.id !== id));
    setPlain((all) => all.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback<Notify>((message, options) => {
    counter.current += 1;
    const toast: Toast = {
      id: counter.current,
      message,
      undo: options?.undo,
      action: options?.action,
    };
    setAnnounced(message);
    if (toast.undo) setUndoable((all) => [...all, toast].slice(-MAX_UNDO));
    else setPlain((all) => [...all, toast].slice(-MAX_PLAIN));
  }, []);

  // Ctrl+Z triggers the most recent pending Undo, unless the owner is typing in a field.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z") {
        return;
      }
      if (isTextTarget(event.target)) return;
      const latest = undoRef.current.at(-1);
      if (!latest?.undo) return;
      event.preventDefault();
      close(latest.id);
      latest.undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const value = useMemo(() => notify, [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="sr" role="status" aria-live="polite">
        {announced}
      </div>
      <div className="toast-region">
        {undoable.map((toast) => (
          <ToastItem key={toast.id} toast={toast} duration={UNDO_MS} onClose={close} />
        ))}
        {plain.map((toast) => (
          <ToastItem key={toast.id} toast={toast} duration={PLAIN_MS} onClose={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
