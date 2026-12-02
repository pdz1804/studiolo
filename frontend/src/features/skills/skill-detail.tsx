import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type SkillRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { refreshSkills } from "./queries";

type Props = {
  skill: SkillRecord;
  onEdit: () => void;
  onOpen: (id: string | undefined) => void;
};

/** Everything about one skill, with the actions that fit its tier. System skills are read-only. */
export function SkillDetail({ skill, onEdit, onOpen }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const yours = skill.tier === "yours";
  const manifest = skill.manifest;
  const grants = manifest?.allowed_actions ?? [];

  const duplicate = useMutation({
    mutationFn: () => api.duplicateSkill(skill.id),
    onSuccess: async (copy) => {
      await refreshSkills(client);
      toast(`Copied to Yours as /${copy.id}`);
      onOpen(copy.id);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteSkill(skill.id),
    onSuccess: async () => {
      await refreshSkills(client);
      onOpen(undefined);
      toast(`/${skill.id} moved to Trash. Undo with Ctrl+Z.`, {
        undo: () => {
          api
            .restoreSkill(skill.id)
            .then(() => refreshSkills(client))
            .then(() => onOpen(skill.id))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  if (!manifest) {
    return (
      <section className="agent-panel" aria-label={`/${skill.id}`}>
        <h2>/{skill.id}</h2>
        <p className="err" role="alert">
          This skill file cannot be read: {skill.error}
        </p>
        <p className="muted sm">
          Fix <span className="idf">vault/.studiolo/skills/{skill.id}/SKILL.md</span>. Studiolo
          leaves it exactly as it is.
        </p>
      </section>
    );
  }

  return (
    <section className="agent-panel" aria-label={`/${skill.id}`}>
      <h2>/{skill.id}</h2>
      <dl className="fields" aria-label="Skill details">
        <dt>When to use</dt>
        <dd>{manifest.description}</dd>
        <dt>Run it with</dt>
        <dd>
          <span className="idf">/{skill.id}</span> in the message box
        </dd>
        <dt>Kind</dt>
        <dd>{yours ? "Yours" : "System (read-only)"}</dd>
        <dt>Allowed actions</dt>
        <dd>
          {grants.length === 0
            ? "None: it only gives instructions."
            : grants.map((a, i) => (
                <span key={a}>
                  {i > 0 && ", "}
                  <span className="idf">{a}</span>
                  {(skill.unavailable_actions ?? []).includes(a) && (
                    <span className="muted sm"> (not connected yet)</span>
                  )}
                </span>
              ))}
        </dd>
        <dt>Used by</dt>
        <dd>
          {(skill.used_by ?? []).length === 0
            ? "No agent attaches it yet."
            : (skill.used_by ?? []).map((id) => `@${id}`).join(", ")}
        </dd>
        {(skill.resources ?? []).length > 0 && (
          <>
            <dt>Resources</dt>
            <dd>
              {(skill.resources ?? []).map((r, i) => (
                <span key={r}>
                  {i > 0 && ", "}
                  <span className="idf">{r}</span>
                </span>
              ))}
            </dd>
          </>
        )}
        <dt>File</dt>
        <dd>
          <span className="idf">
            {yours ? "vault/.studiolo/skills/" : "system/skills/"}
            {skill.id}/SKILL.md
          </span>
        </dd>
      </dl>
      <p className="muted sm">
        A skill can only narrow what an agent may do: it never gives an agent an action the agent
        does not already have.
      </p>
      <div className="row-acts">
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
      <h3 className="sec-h">SKILL.md</h3>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable text box must be keyboard reachable */}
      <pre className="agent-yaml" tabIndex={0}>
        {skill.skill_md}
      </pre>
    </section>
  );
}
