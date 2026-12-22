import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { type AutomationRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { AutomationBuilder } from "./automation-builder";
import { AutomationDetail } from "./automation-detail";
import { describeTrigger, STATUS_LABEL } from "./automation-logic";
import "./automations.css";
import { DigestTurnOn } from "../today/digest-turn-on";
import { refreshAutomations, useAutomations } from "./queries";

export type AutomationsSearch = {
  /** The open automation's id. */
  auto?: string;
  /** "new" for the builder on a new automation, or an id to edit. */
  edit?: string;
};

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

export function validateAutomationsSearch(raw: Record<string, unknown>): AutomationsSearch {
  return { auto: text(raw.auto), edit: text(raw.edit) };
}

function AutomationRow({
  auto,
  current,
  onOpen,
}: {
  auto: AutomationRecord;
  current: boolean;
  onOpen: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: () => api.setAutomationEnabled(auto.id, !auto.enabled),
    onSuccess: () => refreshAutomations(client),
    onError: (e) => toast(toApiError(e).message),
  });
  const failed = auto.last_status === "failed";
  return (
    <div className="item-row" aria-current={current}>
      <button type="button" className="ir-main" onClick={onOpen}>
        <span className="ir-name">{auto.name}</span>
        <span className="ir-desc">
          {describeTrigger(auto)} · @{auto.agent_id}
          {auto.skill ? ` /${auto.skill}` : ""}
        </span>
        <span className={failed ? "ir-meta late" : "ir-meta"}>
          {auto.enabled && auto.next_run_at ? `next ${formatDateTime(auto.next_run_at)} · ` : ""}
          {auto.last_run_at
            ? `last ${STATUS_LABEL[auto.last_status ?? ""] ?? ""}, ${formatDateTime(auto.last_run_at)}`
            : "never run"}
        </span>
        {auto.last_error && <span className="ir-desc late">{auto.last_error}</span>}
      </button>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={auto.enabled}
        aria-label={`${auto.name} on or off`}
        disabled={toggle.isPending}
        onClick={() => toggle.mutate()}
      />
    </div>
  );
}

/** Automations: a trigger that starts an agent run, while Studiolo is open. */
export function AutomationsPage() {
  const search = useSearch({ from: "/automations" });
  const navigate = useNavigate({ from: "/automations" });
  const client = useQueryClient();
  const toast = useToast();
  const automations = useAutomations();
  const list = automations.data?.automations ?? [];
  const trashed = automations.data?.trashed ?? [];
  const open = list.find((a) => a.id === search.auto);
  const editing = search.edit === "new" ? "new" : list.find((a) => a.id === search.edit);

  const go = useCallback(
    (patch: AutomationsSearch) => void navigate({ search: (prev) => ({ ...prev, ...patch }) }),
    [navigate],
  );

  const restore = useMutation({
    mutationFn: (id: string) => api.restoreAutomation(id),
    onSuccess: async (auto) => {
      await refreshAutomations(client);
      toast(`Restored "${auto.name}", switched off`);
      go({ auto: auto.id });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <section className="agents-v" aria-label="Automations">
      <div className="view-h">
        <h1 className="view-title">Automations</h1>
        <span className="muted">
          A trigger starts an agent. They run only while Studiolo is open.
        </span>
        <div className="view-acts">
          {automations.data && <DigestTurnOn />}
          <button
            className="btn primary"
            type="button"
            onClick={() => go({ edit: "new", auto: undefined })}
          >
            New automation
          </button>
        </div>
      </div>
      {automations.isError && (
        <p className="err" role="alert">
          {toApiError(automations.error).message}
        </p>
      )}
      <div className="agents-body">
        <div className="item-list">
          {automations.isPending && <p className="muted">Loading automations</p>}
          {!automations.isPending && list.length === 0 && (
            <div className="empty">
              <b>No automations yet.</b>
              <p>
                Try "every Sunday at 20:00, run /weekly-digest with @digest-clerk". The digest lands
                as a draft in To review.
              </p>
            </div>
          )}
          {list.map((auto) => (
            <AutomationRow
              key={auto.id}
              auto={auto}
              current={auto.id === search.auto}
              onOpen={() => go({ auto: auto.id, edit: undefined })}
            />
          ))}
          {trashed.length > 0 && (
            <>
              <h2 className="sec-h">Recently deleted</h2>
              {trashed.map((auto) => (
                <div className="item-row" key={auto.id}>
                  <span className="ir-name">{auto.name}</span>
                  <button
                    type="button"
                    className="btn ghost sm"
                    aria-label={`Restore ${auto.name}`}
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(auto.id)}
                  >
                    Restore
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
        <div>
          {editing ? (
            <AutomationBuilder
              key={editing === "new" ? "new" : editing.id}
              auto={editing === "new" ? undefined : editing}
              topics={automations.data?.topics ?? []}
              onSaved={(id) => go({ auto: id, edit: undefined })}
              onCancel={() => go({ edit: undefined })}
            />
          ) : open ? (
            <AutomationDetail
              key={open.id}
              auto={open}
              schedulerRunning={automations.data?.scheduler_running ?? false}
              onEdit={() => go({ edit: open.id })}
              onOpen={(id) => go({ auto: id, edit: undefined })}
            />
          ) : (
            <div className="empty">
              <b>Pick an automation.</b>
              <p>See when it runs next, what happened last time, and run it now.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
