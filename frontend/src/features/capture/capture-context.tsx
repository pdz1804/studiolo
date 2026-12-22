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
import { api, type CaptureStatus } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";

/** One capture the owner started in this session, with its last known status. */
export type TrackedCapture = {
  snapshotId: string;
  url: string;
  status: CaptureStatus["status"];
  error: string | null;
  draftCount: number;
  title: string | null;
  startedAt: number;
  /** Polling gave up: no draft appeared in time. A late event can still revive it. */
  stalled: boolean;
};

type CaptureApi = {
  captures: TrackedCapture[];
  /** The capture field's text, shared so a capture link can prefill it. */
  draft: string;
  setDraft: (value: string) => void;
  submit: (url: string) => Promise<boolean>;
  /** Re-read unfinished captures. `fromEvent` also re-checks stalled ones. */
  refresh: (fromEvent?: boolean) => void;
  dismiss: (snapshotId: string) => void;
  /** Follow a capture that already exists (a retry): its result is announced like a new one. */
  track: (capture: CaptureStatus) => void;
};

const CaptureContext = createContext<CaptureApi | null>(null);

export function useCaptures(): CaptureApi {
  const value = useContext(CaptureContext);
  if (!value) throw new Error("useCaptures needs a CaptureProvider");
  return value;
}

const POLL_MS = 4000;
/** How long to wait for a draft before saying it is not coming without a model. */
export const STALL_MS = 120_000;

const drafted = (c: TrackedCapture) => c.status === "fetched" && c.draftCount > 0;
const finished = (c: TrackedCapture) => c.status === "failed" || drafted(c);

export function CaptureProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [captures, setCaptures] = useState<TrackedCapture[]>([]);
  const [draft, setDraft] = useState("");
  const announced = useRef(new Set<string>());
  const inflight = useRef(new Set<string>());
  const issued = useRef(new Map<string, number>());
  const latest = useRef(captures);
  latest.current = captures;

  const refresh = useCallback(
    (fromEvent = false) => {
      for (const capture of latest.current) {
        if (finished(capture) || (capture.stalled && !fromEvent)) continue;
        const id = capture.snapshotId;
        if (inflight.current.has(id)) continue; // one request per capture at a time
        inflight.current.add(id);
        const ticket = (issued.current.get(id) ?? 0) + 1;
        issued.current.set(id, ticket);
        api
          .captureGet(id)
          .then((s) => {
            if (issued.current.get(id) !== ticket) return; // an older answer arrived late
            const stalled =
              s.status !== "failed" &&
              s.status !== "waiting_for_budget" &&
              s.draft_ids.length === 0 &&
              Date.now() - capture.startedAt > STALL_MS;
            const next: TrackedCapture = {
              snapshotId: s.snapshot_id,
              url: s.url,
              status: s.status,
              error: s.error,
              draftCount: s.draft_ids.length,
              title: s.title,
              startedAt: capture.startedAt,
              stalled,
            };
            setCaptures((all) => all.map((c) => (c.snapshotId === id ? next : c)));
            if (
              (finished(next) || next.stalled) &&
              !announced.current.has(`${id}:${next.stalled}`)
            ) {
              announced.current.add(`${id}:${next.stalled}`);
              toast(
                next.status === "failed"
                  ? `Capture failed: ${next.error ?? "the page could not be fetched"}`
                  : drafted(next)
                    ? `Draft ready from ${next.title ?? next.url}. It is waiting in To review.`
                    : "Fetched, but no draft yet. A drafting model must be set up in Settings.",
              );
            }
          })
          .catch(() => undefined) // a transient read failure is retried by the next event or poll
          .finally(() => inflight.current.delete(id));
      }
    },
    [toast],
  );

  const polling = captures.some((c) => !finished(c) && !c.stalled);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const submit = useCallback(
    async (url: string) => {
      try {
        const out = await api.captureSubmit({ url });
        setCaptures((all) => [
          {
            snapshotId: out.snapshot_id,
            url,
            status: out.status,
            error: null,
            draftCount: 0,
            title: null,
            startedAt: Date.now(),
            stalled: false,
          },
          ...all.filter((c) => c.snapshotId !== out.snapshot_id),
        ]);
        toast("Capturing. The draft will wait in To review.");
        return true;
      } catch (e) {
        toast(`Could not capture: ${toApiError(e).message}`);
        return false;
      }
    },
    [toast],
  );

  const dismiss = useCallback(
    (snapshotId: string) => setCaptures((all) => all.filter((c) => c.snapshotId !== snapshotId)),
    [],
  );

  const track = useCallback((s: CaptureStatus) => {
    announced.current.delete(`${s.snapshot_id}:false`);
    announced.current.delete(`${s.snapshot_id}:true`);
    setCaptures((all) => [
      {
        snapshotId: s.snapshot_id,
        url: s.url,
        status: s.status,
        error: s.error,
        draftCount: s.draft_ids.length,
        title: s.title,
        startedAt: Date.now(),
        stalled: false,
      },
      ...all.filter((c) => c.snapshotId !== s.snapshot_id),
    ]);
  }, []);

  const value = useMemo(
    () => ({ captures, draft, setDraft, submit, refresh, dismiss, track }),
    [captures, draft, submit, refresh, dismiss, track],
  );
  return <CaptureContext.Provider value={value}>{children}</CaptureContext.Provider>;
}
