import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type AutomationRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { describeTrigger, STATUS_LABEL } from "./automation-logic";
import { refreshAutomations, useAutomationRuns } from "./queries";

type Props = {
  auto: AutomationRecord;
  schedulerRunning: boolean;
  onEdit: () => void;
  onOpen: (id: string | undefined) => void;
};

/** One automation: its schedule state, the controls, and every attempt it has made. */
export function AutomationDetail({ auto, schedulerRunning, onEdit, onOpen }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const runs = useAutomationRuns(auto.id);

  const runNow = useMutation({
    mutationFn: () => api.runAutomationNow(auto.id),
    onSuccess: async () => {
      await refreshAutomations(client);
      toast(`Started "${auto.name}". Its run appears below.`);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteAutomation(auto.id),
    onSuccess: async () => {
      await refreshAutomations(client);
      onOpen(undefined);
      toast(`"${auto.name}" moved to Trash. Undo with Ctrl+Z.`, {
        undo: () => {
          api
            .restoreAutomation(auto.id)
            .then(() => refreshAutomations(client))
            .then(() => onOpen(auto.id))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <section className="agent-panel" aria-label={auto.name}>
      <h2>{auto.name}</h2>
      <dl className="fields" aria-label="Automation details">
        <dt>Status</dt>
        <dd>{auto.enabled ? "On" : "Off"}</dd>
        <dt>Starts</dt>
        <dd>{describeTrigger(auto)}</dd>
        <dt>Agent</dt>
        <dd>@{auto.agent_id}</dd>
        <dt>Skill</dt>
        <dd>{auto.skill ? `/${auto.skill}` : "None"}</dd>
        {auto.prompt && (
          <>
            <dt>Asks</dt>
            <dd>{auto.prompt}</dd>
          </>
        )}
        <dt>Next run</dt>
        <dd>{auto.next_run_at ? formatDateTime(auto.next_run_at) : "Not scheduled"}</dd>
        <dt>Last run</dt>
        <dd>
          {auto.last_run_at
            ? `${formatDateTime(auto.last_run_at)}, ${STATUS_LABEL[auto.last_status ?? ""] ?? ""}`
            : "Never"}
        </dd>
        {auto.last_error && (
          <>
            <dt>Last error</dt>
            <dd className="late">{auto.last_error}</dd>
          </>
        )}
      </dl>
      {!schedulerRunning && (
        <p className="muted sm">
          Automations run only while Studiolo is open, and this window is not connected to it.
        </p>
      )}
      <p className="muted sm">
        Anything it wants to change waits for your approval, like every agent. A run you missed
        while Studiolo was closed happens once when you open it again.
      </p>
      <div className="row-acts">
        <button
          className="btn primary sm"
          type="button"
          disabled={runNow.isPending || !schedulerRunning}
          onClick={() => runNow.mutate()}
        >
          Run now
        </button>
        <button className="btn sm" type="button" onClick={onEdit}>
          Edit
        </button>
        <button
          className="btn ghost sm danger-txt"
          type="button"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          Delete
        </button>
      </div>
      <h3 className="sec-h">Runs</h3>
      {runs.isPending && <p className="muted">Loading runs</p>}
      {runs.data && runs.data.runs.length === 0 && (
        <p className="muted">It has not run yet. Press Run now to try it.</p>
      )}
      {runs.data && runs.data.runs.length > 0 && (
        <ol className="run-list" aria-label="Runs of this automation">
          {runs.data.runs.map((run) => (
            <li key={run.id}>
              <span className="run-when">{formatDateTime(run.finished_at ?? run.created_at)}</span>
              <span
                className={`tag ${run.status === "failed" ? "fail" : run.status === "succeeded" ? "ok" : ""}`}
              >
                {STATUS_LABEL[run.status] ?? run.status}
              </span>
              <span className="muted sm">
                {run.trigger_text.split(" (slot")[0]}
                {run.attempt > 1 && ` · try ${run.attempt}`}
              </span>
              {run.summary && <span className="run-note">{run.summary}</span>}
              {run.error && <span className="run-note late">{run.error}</span>}
              {run.status === "retrying" && run.retry_at && (
                <span className="run-note muted">Next try {formatDateTime(run.retry_at)}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
