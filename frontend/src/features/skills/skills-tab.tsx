import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type SkillRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { refreshSkills, useSkills } from "./queries";
import { SkillBuilder } from "./skill-builder";
import { SkillDetail } from "./skill-detail";

type Props = {
  /** The open skill's id. */
  open: string | undefined;
  /** "new", or a skill id being edited. */
  edit: string | undefined;
  go: (patch: { skill?: string; edit?: string }) => void;
};

function SkillRow({
  skill,
  current,
  onOpen,
}: {
  skill: SkillRecord;
  current: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="item-row" aria-current={current}>
      <button type="button" className="ir-main" onClick={onOpen}>
        <span className="ir-name">
          /{skill.id}
          <span className={skill.tier === "system" ? "tag sys" : "tag"}>
            {skill.tier === "system" ? "System" : "Yours"}
          </span>
          {!skill.manifest && <span className="tag draft">broken file</span>}
        </span>
        <span className="ir-desc">{skill.manifest?.description ?? skill.error}</span>
        {skill.manifest && (
          <span className="ir-meta">
            {(skill.manifest.allowed_actions ?? []).length}{" "}
            {(skill.manifest.allowed_actions ?? []).length === 1 ? "action" : "actions"}
            {(skill.used_by ?? []).length > 0 &&
              ` · used by ${(skill.used_by ?? []).map((a) => `@${a}`).join(", ")}`}
          </span>
        )}
      </button>
    </div>
  );
}

/** The Skills tab: System (read-only) and Yours, with the builder. */
export function SkillsTab({ open, edit, go }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const skills = useSkills();
  const list = skills.data?.skills ?? [];
  const trashed = skills.data?.trashed ?? [];
  const openSkill = list.find((s) => s.id === open);
  const editing = edit === "new" ? "new" : list.find((s) => s.id === edit);

  const restore = useMutation({
    mutationFn: (id: string) => api.restoreSkill(id),
    onSuccess: async (skill) => {
      await refreshSkills(client);
      toast(`Restored /${skill.id}`);
      go({ skill: skill.id });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  return (
    <>
      {skills.isError && (
        <p className="err" role="alert">
          {toApiError(skills.error).message}
        </p>
      )}
      <div className="agents-body">
        <div className="item-list">
          {skills.isPending && <p className="muted">Loading skills</p>}
          {list.map((skill) => (
            <SkillRow
              key={skill.id}
              skill={skill}
              current={skill.id === open}
              onOpen={() => go({ skill: skill.id, edit: undefined })}
            />
          ))}
          {trashed.length > 0 && (
            <>
              <h2 className="sec-h">Recently deleted</h2>
              {trashed.map((skill) => (
                <div className="item-row" key={skill.id}>
                  <span className="ir-name">/{skill.id}</span>
                  <button
                    type="button"
                    className="btn ghost sm"
                    aria-label={`Restore /${skill.id}`}
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(skill.id)}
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
            <SkillBuilder
              key={editing === "new" ? "new" : editing.id}
              skill={editing === "new" ? undefined : editing}
              grantable={skills.data?.grantable ?? []}
              onSaved={(id) => go({ skill: id, edit: undefined })}
              onCancel={() => go({ edit: undefined })}
            />
          ) : openSkill ? (
            <SkillDetail
              key={openSkill.id}
              skill={openSkill}
              onEdit={() => go({ edit: openSkill.id })}
              onOpen={(id) => go({ skill: id, edit: undefined })}
            />
          ) : (
            <div className="empty">
              <b>Pick a skill.</b>
              <p>
                A skill is a set of instructions an agent can load. Type / in the message box to use
                one, or drop a folder with a SKILL.md into your vault.
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
