import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { type AgentRecord, api, type GrantableAction } from "../../api/actions";
import { toApiError } from "../../api/client";
import { DiscardPrompt, useDirtyGuard } from "../../ui/dirty-guard";
import { useToast } from "../../ui/toast";
import { refreshAgents, useProfiles } from "./queries";

type Props = {
  /** The agent being edited; undefined starts a new one. */
  agent?: AgentRecord;
  grantable: GrantableAction[];
  onSaved: (id: string) => void;
  onCancel: () => void;
};

/** Create or edit one of Yours. Unsaved edits are guarded; grants can only come from the agent surface. */
export function AgentBuilder({ agent, grantable, onSaved, onCancel }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const profiles = useProfiles();
  const spec = agent?.spec ?? null;
  const initial = {
    name: spec?.name ?? "",
    description: spec?.description ?? "",
    profile: spec?.profile ?? "fast",
    instructions: spec?.instructions ?? "",
    grants: spec?.allowed_actions?.filter((a) => grantable.some((g) => g.name === a)) ?? [],
  };
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [profile, setProfile] = useState(initial.profile);
  const [instructions, setInstructions] = useState(initial.instructions);
  const [grants, setGrants] = useState<string[]>(initial.grants);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const dirty =
    name !== initial.name ||
    description !== initial.description ||
    profile !== initial.profile ||
    instructions !== initial.instructions ||
    grants.join("|") !== initial.grants.join("|");
  const guard = useDirtyGuard(dirty);

  const save = useMutation({
    mutationFn: () =>
      api.saveAgent({
        id: agent?.id ?? null,
        name: name.trim(),
        description: description.trim(),
        profile,
        instructions: instructions.trim(),
        allowed_actions: grants,
        skills: spec?.skills ?? [],
      }),
    onSuccess: async (saved) => {
      guard.allowLeave();
      await refreshAgents(client);
      toast(agent ? `Saved @${saved.id}` : `Created @${saved.id}`);
      onSaved(saved.id);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !instructions.trim()) {
      setError("An agent needs a name and instructions.");
      nameRef.current?.focus();
      return;
    }
    setError(null);
    save.mutate();
  }

  function toggle(action: string) {
    setGrants((all) => (all.includes(action) ? all.filter((a) => a !== action) : [...all, action]));
  }

  const profileNames = [
    ...(profiles.data?.profiles.map((p) => p.name) ?? ["fast", "deep", "offline"]),
  ];
  if (!profileNames.includes(profile)) profileNames.push(profile);

  return (
    <form
      className="form agent-panel"
      onSubmit={submit}
      aria-label={agent ? `Edit @${agent.id}` : "New agent"}
    >
      <h2>{agent ? `Edit @${agent.id}` : "New agent"}</h2>
      <DiscardPrompt guard={guard} />
      <div className="field">
        <label htmlFor={`${formId}-name`}>Name</label>
        <input
          id={`${formId}-name`}
          ref={nameRef}
          className="input"
          value={name}
          maxLength={80}
          required
          aria-invalid={error !== null && !name.trim()}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-desc`}>What it is for</label>
        <input
          id={`${formId}-desc`}
          className="input"
          value={description}
          maxLength={500}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-profile`}>Model profile</label>
        <select
          id={`${formId}-profile`}
          className="input"
          value={profile}
          onChange={(event) => setProfile(event.target.value)}
        >
          {profileNames.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <span className="muted sm">
          Agents never name a model. Set what each profile uses in Settings.
        </span>
      </div>
      <div className="field">
        <label htmlFor={`${formId}-instr`}>Instructions</label>
        <textarea
          id={`${formId}-instr`}
          className="input"
          value={instructions}
          maxLength={20000}
          required
          aria-invalid={error !== null && !instructions.trim()}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </div>
      <fieldset className="checkgrid">
        <legend>Allowed actions</legend>
        {grantable.map((action) => (
          <label key={action.name}>
            <input
              type="checkbox"
              checked={grants.includes(action.name)}
              onChange={() => toggle(action.name)}
            />
            <span className="idf">{action.name}</span>
            <span className="muted">
              {action.permission === "read" ? "reads" : "changes things, asks you first"}
            </span>
          </label>
        ))}
        {grantable.length === 0 && <p className="muted">No actions are open to agents.</p>}
      </fieldset>
      <p className="muted sm">Skills arrive in a later phase; you will attach them here.</p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {agent ? "Save agent" : "Create agent"}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
