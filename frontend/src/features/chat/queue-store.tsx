import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { EMPTY_QUEUE, type QueuePause, type QueueState } from "./chat-logic";

type QueueStore = {
  queues: Record<string, QueueState>;
  updateQueue: (id: string, update: (previous: QueueState) => QueueState) => void;
  pauseAll: (pause: QueuePause) => void;
};

const QueueContext = createContext<QueueStore | null>(null);

/** The open window's chat queues: kept above the routes so leaving Chat keeps every message. */
export function QueueProvider({ children }: { children: ReactNode }) {
  const [queues, setQueues] = useState<Record<string, QueueState>>({});
  const updateQueue = useCallback((id: string, update: (previous: QueueState) => QueueState) => {
    setQueues((all) => {
      const current = all[id] ?? EMPTY_QUEUE;
      const next = update(current);
      return next === current ? all : { ...all, [id]: next };
    });
  }, []);
  const pauseAll = useCallback((pause: QueuePause) => {
    setQueues((all) => {
      let changed = false;
      const next: Record<string, QueueState> = {};
      for (const [id, queue] of Object.entries(all)) {
        if (queue.items.length > 0 && queue.pause === null) {
          next[id] = { ...queue, pause };
          changed = true;
        } else {
          next[id] = queue;
        }
      }
      return changed ? next : all;
    });
  }, []);
  const queuedCount = Object.values(queues).reduce((total, queue) => total + queue.items.length, 0);

  // The desktop shell reads this count before its window closes, since a native close skips the
  // page's own beforeunload warning.
  useEffect(() => {
    const page = window as Window & { __studioloQueuedMessages?: number };
    page.__studioloQueuedMessages = queuedCount;
  }, [queuedCount]);
  useEffect(
    () => () => {
      const page = window as Window & { __studioloQueuedMessages?: number };
      page.__studioloQueuedMessages = 0;
    },
    [],
  );
  useEffect(() => {
    if (queuedCount === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queuedCount]);

  const value = useMemo(() => ({ queues, updateQueue, pauseAll }), [queues, updateQueue, pauseAll]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useChatQueues(): QueueStore {
  const store = useContext(QueueContext);
  if (!store) throw new Error("useChatQueues needs a QueueProvider");
  return store;
}
