import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type ProfileTestOutput, type ProfileView } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import "../agents/agents.css";
import { agentKeys, useProfiles } from "../agents/queries";
import { ProfileForm, providerLabel } from "./profile-form";

const DEFAULT_NAMES = ["fast", "deep", "offline"];
const PURPOSE: Record<string, string> = {
  fast: "Everyday chat and drafts from links.",
  deep: "Harder questions and weekly digests.",
  offline: "Runs models on this computer.",
};

function ProfileRow({ profile, onEdit }: { profile: ProfileView; onEdit: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [result, setResult] = useState<ProfileTestOutput | null>(null);
  const test = useMutation({
    mutationFn: () => api.testProfile(profile.name),
    onSuccess: setResult,
    onError: (e) => setResult({ ok: false, message: toApiError(e).message }),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteProfile(profile.name),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
      toast(
        DEFAULT_NAMES.includes(profile.name)
          ? `The ${profile.name} profile is cleared`
          : `Deleted the ${profile.name} profile`,
      );
    },
    onError: (e) => toast(toApiError(e).message),
  });
  const configured = profile.source !== "none";
  return (
    <li className="item-row profile-row">
      <div className="ir-main">
        <span className="ir-name">
          {profile.name}
          {profile.source === "environment" && <span className="tag">from environment</span>}
        </span>
        <span className="ir-desc">
          {configured
            ? `${providerLabel(profile.provider ?? null)} · ${profile.model}`
            : `Not set up. ${PURPOSE[profile.name] ?? ""}`}
        </span>
        {configured && (
          <span className="ir-meta">
            {profile.needs_key ? (profile.key_set ? "key set ✓" : "no key yet") : "no key needed"}
          </span>
        )}
        {result && (
          <span className={result.ok ? "status status-ok" : "err"} role="status">
            {result.ok
              ? `Works: the model answered${result.latency_ms != null ? ` in ${result.latency_ms} ms` : ""}.`
              : result.message}
          </span>
        )}
      </div>
      <span className="row-acts">
        <button className="btn sm" type="button" onClick={onEdit}>
          {configured ? "Edit" : "Set up"}
        </button>
        {configured && (
          <button
            className="btn sm"
            type="button"
            aria-label={`Test connection for ${profile.name}`}
            disabled={test.isPending}
            onClick={() => {
              setResult(null);
              test.mutate();
            }}
          >
            {test.isPending ? "Testing" : "Test connection"}
          </button>
        )}
        {configured && profile.source === "database" && (
          <button
            className="btn ghost sm danger-txt"
            type="button"
            aria-label={`${DEFAULT_NAMES.includes(profile.name) ? "Clear" : "Delete"} the ${profile.name} profile`}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {DEFAULT_NAMES.includes(profile.name) ? "Clear" : "Delete"}
          </button>
        )}
      </span>
    </li>
  );
}

/** Settings: which model each named profile uses. Keys live in the OS keychain, never here. */
export function ProfilesPanel() {
  const profiles = useProfiles();
  const [editing, setEditing] = useState<ProfileView | "new" | null>(null);
  const list = profiles.data?.profiles ?? [];
  return (
    <section className="profiles" aria-labelledby="profiles-h">
      <div className="view-h">
        <h2 className="sec-h" id="profiles-h">
          Model profiles
        </h2>
        <span className="muted">
          Agents ask for a profile by name; the model behind it is chosen here.
        </span>
        <div className="view-acts">
          <button className="btn sm" type="button" onClick={() => setEditing("new")}>
            Add profile
          </button>
        </div>
      </div>
      {profiles.isError && (
        <p className="err" role="alert">
          {toApiError(profiles.error).message}
        </p>
      )}
      {profiles.isPending && <p className="muted">Loading profiles</p>}
      <ul className="item-list" aria-label="Model profiles">
        {list.map((profile) => (
          <ProfileRow key={profile.name} profile={profile} onEdit={() => setEditing(profile)} />
        ))}
      </ul>
      {editing && (
        <ProfileForm
          key={editing === "new" ? "new" : editing.name}
          profile={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
