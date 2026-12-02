import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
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

function FailedRow({ capture }: { capture: CaptureStatus }) {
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
            disabled={undismiss.isPending}
            onClick={() => undismiss.mutate()}
          >
            Bring back
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn sm"
              aria-label={`Retry capture of ${label}`}
              disabled={retry.isPending}
              onClick={() => retry.mutate()}
            >
              Retry
            </button>
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Dismiss failed capture of ${label}`}
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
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

/** The failed (or dismissed) captures as a list; the heading and count live in the inbox. */
export function FailedCaptureList({
  captures,
  label,
}: {
  captures: CaptureStatus[];
  label: string;
}) {
  return (
    <ul className="note-list" aria-label={label}>
      {captures.map((c) => (
        <FailedRow key={c.snapshot_id} capture={c} />
      ))}
    </ul>
  );
}
