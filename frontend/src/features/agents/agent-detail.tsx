import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type AgentRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { TEST_RUN_PROMPT } from "../chat/conversation";
import { refreshAgents } from "./queries";

type Props = {
  agent: AgentRecord;
  /** Open the builder for this agent. */
  onEdit: () => void;
  onOpen: (id: string | undefined) => void;
};

/** Everything about one agent, with the actions that fit its tier. System agents are read-only. */
export function AgentDetail({ agent, onEdit, onOpen }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const spec = agent.spec;
  const yours = agent.tier === "yours";
  const grants = spec?.allowed_actions ?? [];
  const unavailable = agent.unavailable_actions ?? [];
  const skills = spec?.skills ?? [];

  const duplicate = useMutation({
    mutationFn: () => api.duplicateAgent(agent.id),
    onSuccess: async (copy) => {
      await refreshAgents(client);
      toast(`Copied to Yours as @${copy.id}`);
      onOpen(copy.id);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteAgent(agent.id),
    onSuccess: async () => {
      await refreshAgents(client);
      onOpen(undefined);
      toast(`@${agent.id} moved to Trash. Undo with Ctrl+Z.`, {
        undo: () => {
          api
            .restoreAgent(agent.id)
            .then(() => refreshAgents(client))
            .then(() => onOpen(agent.id))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const testRun = useMutation({
    mutationFn: () => api.createThread(agent.id, `Test run: ${spec?.name ?? agent.id}`),
    onSuccess: (thread) =>
      void navigate({ to: "/chat", search: { thread: thread.id, starter: TEST_RUN_PROMPT } }),
    onError: (e) => toast(toApiError(e).message),
  });

  if (!spec) {
    return (
      <section className="agent-panel" aria-label={`@${agent.id}`}>
        <h2>@{agent.id}</h2>
        <p className="err" role="alert">
          This agent file cannot be read: {agent.error}
        </p>
        <p className="muted sm">
          Fix the file in <span className="idf">vault/.studiolo/agents/{agent.id}.yaml</span>.
          Studiolo leaves it exactly as it is.
        </p>
      </section>
    );
  }

  return (
    <section className="agent-panel" aria-label={`@${agent.id}`}>
      <h2>@{spec.name}</h2>
      <dl className="fields" aria-label="Agent details">
        <dt>What it is for</dt>
        <dd>{spec.description || "No description."}</dd>
        <dt>Kind</dt>
        <dd>{yours ? "Yours" : "System (read-only)"}</dd>
        <dt>Model profile</dt>
        <dd>
          <span className="idf">{spec.profile}</span>
        </dd>
        <dt>Allowed actions</dt>
        <dd>
          {grants.length === 0
            ? "None: it can only answer in words."
            : grants.map((a, i) => (
                <span key={a}>
                  {i > 0 && ", "}
                  <span className="idf">{a}</span>
                  {unavailable.includes(a) && (
                    <span className="muted sm"> (not connected yet)</span>
                  )}
                </span>
              ))}
        </dd>
        <dt>Skills</dt>
        <dd>{skills.length === 0 ? "None yet." : skills.join(", ")}</dd>
        <dt>File</dt>
        <dd>
          <span className="idf">
            {yours ? `vault/.studiolo/agents/${agent.id}.yaml` : `system/agents/${agent.id}.yaml`}
          </span>
        </dd>
      </dl>
      <div className="row-acts">
        {spec.chat ? (
          <button
            className="btn primary sm"
            type="button"
            disabled={testRun.isPending || !agent.enabled}
            onClick={() => testRun.mutate()}
          >
            Test run
          </button>
        ) : (
          <span className="muted sm">Runs by itself when you capture a link.</span>
        )}
        {yours ? (
          <>
            <button className="btn sm" type="button" onClick={onEdit}>
              Edit
            </button>
            <button
              className="btn sm"
              type="button"
              disabled={duplicate.isPending}
              onClick={() => duplicate.mutate()}
            >
              Duplicate
            </button>
            <button
              className="btn ghost sm danger-txt"
              type="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete
            </button>
          </>
        ) : (
          <button
            className="btn sm"
            type="button"
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate()}
          >
            Duplicate to edit
          </button>
        )}
      </div>
      <h3 className="sec-h">Instructions</h3>
      <pre className="agent-yaml">{spec.instructions}</pre>
    </section>
  );
}
