import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { api, type GrantableAction, type SkillRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { DiscardPrompt, useDirtyGuard } from "../../ui/dirty-guard";
import { useToast } from "../../ui/toast";
import { refreshSkills } from "./queries";

type Props = {
  /** The skill being edited; undefined starts a new one. */
  skill?: SkillRecord;
  grantable: GrantableAction[];
  onSaved: (id: string) => void;
  onCancel: () => void;
};

/** Create or edit one of Yours. Grants can only name actions agents may call. */
export function SkillBuilder({ skill, grantable, onSaved, onCancel }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const manifest = skill?.manifest ?? null;
  const initial = {
    name: skill?.id ?? "",
    description: manifest?.description ?? "",
    body: skill?.body ?? "",
    grants: manifest?.allowed_actions?.filter((a) => grantable.some((g) => g.name === a)) ?? [],
  };
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [body, setBody] = useState(initial.body);
  const [grants, setGrants] = useState<string[]>(initial.grants);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const dirty =
    name !== initial.name ||
    description !== initial.description ||
    body !== initial.body ||
    grants.join("|") !== initial.grants.join("|");
  const guard = useDirtyGuard(dirty);

  const save = useMutation({
    mutationFn: () =>
      api.saveSkill({
        id: skill?.id ?? null,
        name: name.trim(),
        description: description.trim(),
        body: body.trim(),
        allowed_actions: grants,
      }),
    onSuccess: async (saved) => {
      guard.allowLeave();
      await refreshSkills(client);
      toast(skill ? `Saved /${saved.id}` : `Created /${saved.id}`);
      onSaved(saved.id);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !description.trim() || !body.trim()) {
      setError("A skill needs a name, a line on when to use it, and instructions.");
      nameRef.current?.focus();
      return;
    }
    setError(null);
    save.mutate();
  }

  function toggle(action: string) {
    setGrants((all) => (all.includes(action) ? all.filter((a) => a !== action) : [...all, action]));
  }

  return (
    <form
      className="form agent-panel"
      onSubmit={submit}
      aria-label={skill ? `Edit /${skill.id}` : "New skill"}
    >
      <h2>{skill ? `Edit /${skill.id}` : "New skill"}</h2>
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
          readOnly={skill !== undefined}
          aria-invalid={error !== null && !name.trim()}
          onChange={(event) => setName(event.target.value)}
        />
        <span className="muted sm">
          {skill
            ? "The name is the folder name and cannot change."
            : "You will type /name to use it."}
        </span>
      </div>
      <div className="field">
        <label htmlFor={`${formId}-desc`}>When to use it</label>
        <input
          id={`${formId}-desc`}
          className="input"
          value={description}
          maxLength={500}
          required
          aria-invalid={error !== null && !description.trim()}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-body`}>Instructions (the SKILL.md text)</label>
        <textarea
          id={`${formId}-body`}
          className="input"
          value={body}
          maxLength={20000}
          required
          aria-invalid={error !== null && !body.trim()}
          onChange={(event) => setBody(event.target.value)}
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
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {skill ? "Save skill" : "Create skill"}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
