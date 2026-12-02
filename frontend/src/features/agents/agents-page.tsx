import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { type AgentRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import { useSkills } from "../skills/queries";
import { SkillsTab } from "../skills/skills-tab";
import { AgentBuilder } from "./agent-builder";
import { AgentDetail } from "./agent-detail";
import "./agents.css";
import { refreshAgents, useAgents } from "./queries";

export type AgentsTab = "agents" | "skills";
export type AgentsSearch = {
  tab?: AgentsTab;
  /** The open agent's id. */
  agent?: string;
  /** The open skill (Skills tab). */
  skill?: string;
  /** "new" for the builder on a new agent or skill, or an id to edit. */
  edit?: string;
};

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

export function validateAgentsSearch(raw: Record<string, unknown>): AgentsSearch {
  return {
    tab: raw.tab === "skills" ? "skills" : undefined,
    agent: text(raw.agent),
    skill: text(raw.skill),
    edit: text(raw.edit),
  };
}

function actionCount(actions: string[] | undefined): string {
  const n = actions?.length ?? 0;
  return `${n} ${n === 1 ? "action" : "actions"}`;
}

function AgentRow({
  agent,
  current,
  onOpen,
}: {
  agent: AgentRecord;
  current: boolean;
  onOpen: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: () => api.setAgentEnabled(agent.id, !agent.enabled),
    onSuccess: () => refreshAgents(client),
    onError: (e) => toast(toApiError(e).message),
  });
  const spec = agent.spec;
  return (
    <div className="item-row" aria-current={current}>
      <button type="button" className="ir-main" onClick={onOpen}>
        <span className="ir-name">
          @{spec?.name ?? agent.id}
          <span className={agent.tier === "system" ? "tag sys" : "tag"}>
            {agent.tier === "system" ? "System" : "Yours"}
          </span>
          {!spec && <span className="tag draft">broken file</span>}
        </span>
        <span className="ir-desc">{spec?.description ?? agent.error}</span>
        {spec && (
          <span className="ir-meta">
            {spec.profile} · {actionCount(spec.allowed_actions)}
            {spec.chat ? (agent.enabled ? " · on" : " · off") : " · runs on capture"}
          </span>
        )}
      </button>
      {spec?.chat && (
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={agent.enabled}
          aria-label={`@${spec.name} on or off`}
          disabled={toggle.isPending}
          onClick={() => toggle.mutate()}
        />
      )}
    </div>
  );
}

/** Agents and skills: System (read-only) and Yours, with the builder. */
export function AgentsPage() {
  const search = useSearch({ from: "/agents" });
  const navigate = useNavigate({ from: "/agents" });
  const client = useQueryClient();
  const toast = useToast();
  const agents = useAgents();
  const skills = useSkills();
  const tab = search.tab ?? "agents";
  const list = agents.data?.agents ?? [];
  const trashed = agents.data?.trashed ?? [];
  const open = list.find((a) => a.id === search.agent);
  const editing = search.edit === "new" ? "new" : list.find((a) => a.id === search.edit);

  const go = useCallback(
    (patch: AgentsSearch) => void navigate({ search: (prev) => ({ ...prev, ...patch }) }),
    [navigate],
  );

  const restore = useMutation({
    mutationFn: (id: string) => api.restoreAgent(id),
    onSuccess: async (agent) => {
      await refreshAgents(client);
      toast(`Restored @${agent.id}`);
      go({ agent: agent.id });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <section className="agents-v" aria-label="Agents and skills">
      <div className="view-h">
        <h1 className="view-title">Agents &amp; skills</h1>
        <span className="muted">Yours first, then System. System ones are read-only.</span>
        <div className="view-acts">
          {tab === "agents" ? (
            <button
              className="btn primary"
              type="button"
              onClick={() => go({ edit: "new", agent: undefined })}
            >
              New agent
            </button>
          ) : (
            <button
              className="btn primary"
              type="button"
              onClick={() => go({ edit: "new", skill: undefined })}
            >
              New skill
            </button>
          )}
        </div>
      </div>
      <Tabs
        tabs={[
          { key: "agents", label: `Agents · ${list.length}` },
          { key: "skills", label: `Skills · ${skills.data?.skills.length ?? 0}` },
        ]}
        value={tab}
        onChange={(key) =>
          go({
            tab: key === "agents" ? undefined : key,
            agent: undefined,
            skill: undefined,
            edit: undefined,
          })
        }
        label="Agents and skills"
        idPrefix="agents"
      />
      <div role="tabpanel" id="agents-panel" aria-labelledby={`agents-tab-${tab}`}>
        {tab === "skills" ? (
          <SkillsTab open={search.skill} edit={search.edit} go={go} />
        ) : (
          <>
            {agents.isError && (
              <p className="err" role="alert">
                {toApiError(agents.error).message}
              </p>
            )}
            <div className="agents-body">
              <div className="item-list">
                {agents.isPending && <p className="muted">Loading agents</p>}
                {list.map((agent) => (
                  <AgentRow
                    key={agent.id}
                    agent={agent}
                    current={agent.id === search.agent}
                    onOpen={() => go({ agent: agent.id, edit: undefined })}
                  />
                ))}
                {trashed.length > 0 && (
                  <>
                    <h2 className="sec-h">Recently deleted</h2>
                    {trashed.map((agent) => (
                      <div className="item-row" key={agent.id}>
                        <span className="ir-name">@{agent.spec?.name ?? agent.id}</span>
                        <button
                          type="button"
                          className="btn ghost sm"
                          aria-label={`Restore @${agent.id}`}
                          disabled={restore.isPending}
                          onClick={() => restore.mutate(agent.id)}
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
                  <AgentBuilder
                    key={editing === "new" ? "new" : editing.id}
                    agent={editing === "new" ? undefined : editing}
                    grantable={agents.data?.grantable ?? []}
                    onSaved={(id) => go({ agent: id, edit: undefined })}
                    onCancel={() => go({ edit: undefined })}
                  />
                ) : open ? (
                  <AgentDetail
                    key={open.id}
                    agent={open}
                    onEdit={() => go({ edit: open.id })}
                    onOpen={(id) => go({ agent: id, edit: undefined })}
                  />
                ) : (
                  <div className="empty">
                    <b>Pick an agent.</b>
                    <p>See what it can do and which actions it may call, or make a new one.</p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
