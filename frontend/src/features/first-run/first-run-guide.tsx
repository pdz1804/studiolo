import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { api, type FirstRunSetInput } from "../../api/actions";
import { toApiError } from "../../api/client";
import { Tag } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { useProfiles } from "../agents/queries";
import { keys as libraryKeys, useReviewItems } from "../library/queries";
import "./first-run.css";

const firstRunKey = ["first-run"] as const;

function Step({
  title,
  text,
  done,
  action,
}: {
  title: string;
  text: string;
  done: boolean;
  action: ReactNode;
}) {
  return (
    <li className="first-run-step">
      <span className="first-run-step-text">
        <b>{title}</b>
        <span className="muted sm">{text}</span>
      </span>
      <Tag kind={done ? "ok" : undefined}>{done ? "Done" : "To do"}</Tag>
      {action}
    </li>
  );
}

function focusCapture() {
  const field = document.getElementById("cap");
  if (field instanceof HTMLInputElement) field.focus();
}

/** The first-run guide: set up a model, capture a link, accept a draft. Each step ticks itself. */
export function FirstRunGuide() {
  const client = useQueryClient();
  const toast = useToast();
  const firstRun = useQuery({ queryKey: firstRunKey, queryFn: api.firstRun });
  const profiles = useProfiles();
  const notes = useQuery({
    queryKey: libraryKeys.notes({ limit: 1 }),
    queryFn: () => api.notes({ limit: 1 }),
  });
  const review = useReviewItems();

  const save = useMutation({
    mutationFn: (status: FirstRunSetInput["status"]) => api.setFirstRun(status),
    onSuccess: (state) => client.setQueryData(firstRunKey, state),
    onError: (error) => toast(toApiError(error).message),
  });
  const { mutate } = save;

  const loaded = firstRun.isSuccess && profiles.isSuccess && notes.isSuccess;
  const status = firstRun.data?.status;
  const keyDone = (profiles.data?.profiles ?? []).some((profile) => profile.usable);
  const draftDone = notes.data ? notes.data.total > 0 : false;
  const linkDone = draftDone || (review.data?.items.length ?? 0) > 0;
  const allDone = keyDone && linkDone && draftDone;
  const finished = useRef(false);
  const skipped = useRef(false);

  useEffect(() => {
    if (status !== "open" || !allDone || finished.current) return;
    finished.current = true;
    mutate("finished");
  }, [status, allDone, mutate]);

  useEffect(() => {
    if (!skipped.current || status !== "dismissed") return;
    skipped.current = false;
    const target =
      document.getElementById("cap") ??
      document.querySelector<HTMLElement>(
        "main.view h1, main.view h2, [data-list-heading], [data-board-heading]",
      );
    target?.focus();
  }, [status]);

  if (!loaded || status !== "open" || allDone) return null;

  const skip = () => {
    if (save.isPending) return;
    skipped.current = true;
    mutate("dismissed");
  };

  return (
    <section className="first-run" aria-labelledby="first-run-h">
      <div className="first-run-head">
        <h2 className="first-run-title" id="first-run-h">
          Get started
        </h2>
        <p className="muted sm">
          Three short steps: set up a model, capture a link, accept your first draft.
        </p>
        <button
          type="button"
          className="btn ghost sm first-run-skip"
          disabled={save.isPending}
          onClick={skip}
        >
          Skip guide
        </button>
      </div>
      <ol className="first-run-steps">
        <Step
          title="Set up a model key"
          text="Add a provider key or an Ollama model in Settings."
          done={keyDone}
          action={
            <Link to="/settings" className="btn sm">
              Set up a model
            </Link>
          }
        />
        <Step
          title="Capture your first link"
          text="Paste a page address in the capture field at the top and press Capture."
          done={linkDone}
          action={
            <button type="button" className="btn sm" onClick={focusCapture}>
              Focus capture field
            </button>
          }
        />
        <Step
          title="Accept your first draft"
          text="Read the draft in To review and accept it into your Library."
          done={draftDone}
          action={
            <Link to="/library" search={{ c: "review" }} className="btn sm">
              Open review inbox
            </Link>
          }
        />
      </ol>
    </section>
  );
}
