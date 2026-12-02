import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toApiError } from "../../api/client";
import type { CaptureStatus } from "../../api/generated";
import { formatDateTime } from "../../ui/format";
import { Tag } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { useCaptures } from "../capture/capture-context";
import { refreshLibrary } from "../library/queries";
import { failedCaptureApi, STEP_LABEL, safeHref } from "./failed-captures-data";
import "./failed-captures.css";

function Address({ url }: { url: string }) {
  const href = safeHref(url);
  // Shown as text first. It becomes a link only for http and https, never javascript: or file:.
  return href ? (
    <a className="fail-url" href={href} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  ) : (
    <span className="fail-url">{url}</span>
  );
}

function FailedRow({ capture, onAct }: { capture: CaptureStatus; onAct: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { track } = useCaptures();
  const step = capture.failed_step;

  const retry = useMutation({
    mutationFn: () => failedCaptureApi.retry(capture.snapshot_id),
    onSuccess: async (next) => {
      await refreshLibrary(client);
      if (next.status === "failed") {
        toast("That capture was not waiting to be retried.");
        return;
      }
      track(next); // the capture strip and its toasts report how the retry ends
      toast(`Trying again (attempt ${next.attempts}). You will hear back here.`);
    },
    onError: (e) => toast(`Could not retry: ${toApiError(e).message}`),
  });

  const undismiss = useMutation({
    mutationFn: () => failedCaptureApi.undismiss(capture.snapshot_id),
    onSuccess: () => refreshLibrary(client),
    onError: (e) => toast(`Could not bring it back: ${toApiError(e).message}`),
  });

  const dismiss = useMutation({
    mutationFn: () => failedCaptureApi.dismiss(capture.snapshot_id),
    onSuccess: async () => {
      await refreshLibrary(client);
      toast("Dismissed that failed capture.", {
        // Called after this row has unmounted, so it must not depend on the row's mutation state.
        undo: () => {
          failedCaptureApi
            .undismiss(capture.snapshot_id)
            .then(() => refreshLibrary(client))
            .catch((e) => toast(`Could not bring it back: ${toApiError(e).message}`));
        },
      });
    },
    onError: (e) => toast(`Could not dismiss: ${toApiError(e).message}`),
  });

  const label = capture.url;
  return (
    <li className={capture.dismissed ? "fail-row dismissed" : "fail-row"}>
      <span className="nr-top">
        {step && <Tag kind={capture.dismissed ? undefined : "web"}>{STEP_LABEL[step]}</Tag>}
        <span className="muted sm nr-date">{formatDateTime(capture.failed_at)}</span>
      </span>
      <Address url={capture.url} />
      <span className="fail-reason">{capture.error ?? "Studiolo did not record why."}</span>
      <span className="muted sm">
        {capture.attempts} {capture.attempts === 1 ? "attempt" : "attempts"}
      </span>
      <span className="fail-actions">
        {capture.dismissed ? (
          <button
            type="button"
            className="btn ghost sm"
            aria-label={`Bring back failed capture of ${label}`}
            data-primary=""
            aria-disabled={undismiss.isPending}
            onClick={() => {
              if (undismiss.isPending) return;
              onAct();
              undismiss.mutate();
            }}
          >
            Bring back
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn sm"
              aria-label={`Retry capture of ${label}`}
              data-primary=""
              aria-disabled={retry.isPending}
              onClick={() => {
                if (retry.isPending) return;
                onAct();
                retry.mutate();
              }}
            >
              Retry
            </button>
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Dismiss failed capture of ${label}`}
              aria-disabled={dismiss.isPending}
              onClick={() => {
                if (dismiss.isPending) return;
                onAct();
                dismiss.mutate();
              }}
            >
              Dismiss
            </button>
          </>
        )}
        {step === "waiting_for_model" && !capture.dismissed && (
          <Link to="/settings" className="lnk strong">
            Set up a drafting model in Settings
          </Link>
        )}
      </span>
    </li>
  );
}

/**
 * Where keyboard focus goes after an action removes a row: the primary button of the row that
 * took its place (or the one before it), or the group heading when the group is empty. Without
 * this the focused button vanishes and focus falls back to the page.
 */
function useFocusAfterAction(ids: string[], headingId: string) {
  const root = useRef<HTMLUListElement>(null);
  const acted = useRef<number | null>(null);
  const key = ids.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the set of rows changes
  useEffect(() => {
    const index = acted.current;
    if (index === null) return;
    acted.current = null;
    const buttons = root.current?.querySelectorAll<HTMLElement>("[data-primary]");
    if (buttons && buttons.length > 0) buttons[Math.min(index, buttons.length - 1)]?.focus();
    else document.getElementById(headingId)?.focus();
  }, [key, headingId]);
  const markActed = (index: number) => {
    acted.current = index;
  };
  return { root, markActed };
}

/** A headed group of failed (or dismissed) captures. The heading can take focus. */
export function CaptureGroup({
  id,
  title,
  captures,
  empty,
  showCount = true,
}: {
  id: string;
  title: string;
  captures: CaptureStatus[];
  empty: string;
  showCount?: boolean;
}) {
  const headingId = `${id}-h`;
  const { root, markActed } = useFocusAfterAction(
    captures.map((c) => c.snapshot_id),
    headingId,
  );
  return (
    <section className="review-group" aria-labelledby={headingId}>
      <h2 className="review-group-h" id={headingId} tabIndex={-1}>
        {title} {showCount && <span className="count">{captures.length}</span>}
      </h2>
      {captures.length === 0 ? (
        <p className="muted sm">{empty}</p>
      ) : (
        <ul className="note-list" aria-label={title} ref={root}>
          {captures.map((c, index) => (
            <FailedRow key={c.snapshot_id} capture={c} onAct={() => markActed(index)} />
          ))}
        </ul>
      )}
    </section>
  );
}
