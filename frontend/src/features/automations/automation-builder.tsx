import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { type AutomationRecord, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { DiscardPrompt, useDirtyGuard } from "../../ui/dirty-guard";
import { useToast } from "../../ui/toast";
import { useAgents } from "../agents/queries";
import { useSkills } from "../skills/queries";
import { SCHEDULE_PRESETS, TOPIC_LABEL } from "./automation-logic";
import { refreshAutomations } from "./queries";

type Kind = "cron" | "event" | "file";
type Props = {
  /** The automation being edited; undefined starts a new one. */
  auto?: AutomationRecord;
  topics: string[];
  onSaved: (id: string) => void;
  onCancel: () => void;
};

/** Create or edit an automation: what starts it, who runs, and what to ask. */
export function AutomationBuilder({ auto, topics, onSaved, onCancel }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const agents = useAgents();
  const skills = useSkills();
  const initial = {
    name: auto?.name ?? "",
    kind: (auto?.kind ?? "cron") as Kind,
    cron: auto?.cron ?? SCHEDULE_PRESETS[0].cron,
    topic: auto?.topic ?? topics[0] ?? "capture.failed",
    path: auto?.watch_path ?? "",
    agent: auto?.agent_id ?? "librarian",
    skill: auto?.skill ?? "",
    prompt: auto?.prompt ?? "",
  };
  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [cron, setCron] = useState(initial.cron);
  const [topic, setTopic] = useState(initial.topic);
  const [path, setPath] = useState(initial.path);
  const [agent, setAgent] = useState(initial.agent);
  const [skill, setSkill] = useState(initial.skill);
  const [prompt, setPrompt] = useState(initial.prompt);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    name !== initial.name ||
    kind !== initial.kind ||
    cron !== initial.cron ||
    topic !== initial.topic ||
    path !== initial.path ||
    agent !== initial.agent ||
    skill !== initial.skill ||
    prompt !== initial.prompt;
  const guard = useDirtyGuard(dirty);

  const save = useMutation({
    mutationFn: () =>
      api.saveAutomation({
        id: auto?.id ?? null,
        name: name.trim(),
        kind,
        cron: kind === "cron" ? cron.trim() : null,
        topic: kind === "event" ? topic : null,
        watch_path: kind === "file" ? path.trim() : null,
        agent_id: agent,
        skill: skill || null,
        prompt: prompt.trim(),
      }),
    onSuccess: async (saved) => {
      guard.allowLeave();
      await refreshAutomations(client);
      toast(auto ? `Saved "${saved.name}"` : `Created "${saved.name}"`);
      onSaved(saved.id);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the automation a name.");
      return;
    }
    if (!skill && !prompt.trim()) {
      setError("Pick a skill or write what the agent should do.");
      return;
    }
    setError(null);
    save.mutate();
  }

  const agentChoices = (agents.data?.agents ?? []).filter((a) => a.spec);
  const skillChoices = (skills.data?.skills ?? []).filter((s) => s.manifest);
  const preset = SCHEDULE_PRESETS.find((p) => p.cron === cron)?.cron ?? "custom";

  return (
    <form
      className="form agent-panel"
      onSubmit={submit}
      aria-label={auto ? `Edit ${auto.name}` : "New automation"}
    >
      <h2>{auto ? `Edit ${auto.name}` : "New automation"}</h2>
      <DiscardPrompt guard={guard} />
      <div className="field">
        <label htmlFor={`${formId}-name`}>Name</label>
        <input
          id={`${formId}-name`}
          className="input"
          value={name}
          maxLength={80}
          required
          aria-invalid={error !== null && !name.trim()}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-kind`}>What starts it</label>
        <select
          id={`${formId}-kind`}
          className="input"
          value={kind}
          onChange={(event) => setKind(event.target.value as Kind)}
        >
          <option value="cron">A schedule</option>
          <option value="event">Something that happens in the app</option>
          <option value="file">A file that changes in your vault</option>
        </select>
      </div>
      {kind === "cron" && (
        <div className="field two">
          <div>
            <label htmlFor={`${formId}-preset`}>When</label>
            <select
              id={`${formId}-preset`}
              className="input"
              value={preset}
              onChange={(event) => event.target.value !== "custom" && setCron(event.target.value)}
            >
              {SCHEDULE_PRESETS.map((p) => (
                <option key={p.cron} value={p.cron}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${formId}-cron`}>Schedule (minute hour day month weekday)</label>
            <input
              id={`${formId}-cron`}
              className="input mono"
              value={cron}
              maxLength={100}
              onChange={(event) => setCron(event.target.value)}
            />
          </div>
        </div>
      )}
      {kind === "event" && (
        <div className="field">
          <label htmlFor={`${formId}-topic`}>When this happens</label>
          <select
            id={`${formId}-topic`}
            className="input"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
          >
            {topics.map((t) => (
              <option key={t} value={t}>
                {TOPIC_LABEL[t] ?? t}
              </option>
            ))}
          </select>
        </div>
      )}
      {kind === "file" && (
        <div className="field">
          <label htmlFor={`${formId}-path`}>Folder or file in your vault</label>
          <input
            id={`${formId}-path`}
            className="input mono"
            value={path}
            placeholder="inbox"
            maxLength={200}
            onChange={(event) => setPath(event.target.value)}
          />
          <span className="muted sm">Hidden folders such as .trash are never watched.</span>
        </div>
      )}
      <div className="field two">
        <div>
          <label htmlFor={`${formId}-agent`}>Agent</label>
          <select
            id={`${formId}-agent`}
            className="input"
            value={agent}
            onChange={(event) => setAgent(event.target.value)}
          >
            {agentChoices.map((a) => (
              <option key={a.id} value={a.id}>
                @{a.spec?.name ?? a.id}
              </option>
            ))}
            {!agentChoices.some((a) => a.id === agent) && <option value={agent}>@{agent}</option>}
          </select>
        </div>
        <div>
          <label htmlFor={`${formId}-skill`}>Skill</label>
          <select
            id={`${formId}-skill`}
            className="input"
            value={skill}
            onChange={(event) => setSkill(event.target.value)}
          >
            <option value="">None</option>
            {skillChoices.map((s) => (
              <option key={s.id} value={s.id}>
                /{s.id}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${formId}-prompt`}>What to ask (optional with a skill)</label>
        <textarea
          id={`${formId}-prompt`}
          className="input"
          value={prompt}
          maxLength={4000}
          onChange={(event) => setPrompt(event.target.value)}
        />
        <span className="muted sm">
          The skill only narrows the agent: it never gives it an action the agent does not have.
        </span>
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {auto ? "Save automation" : "Create automation"}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
