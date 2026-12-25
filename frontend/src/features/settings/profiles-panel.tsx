import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  api,
  type ProfileSaveInput,
  type ProfileTestOutput,
  type ProfileView,
} from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import "../agents/agents.css";
import { agentKeys, useProfiles } from "../agents/queries";
import { ProfileForm, providerLabel } from "./profile-form";
import { modelCatalogKey } from "./queries";
import { THINKING_CHOICES, THINKING_LABELS } from "./thinking";
import "./models.css";

const DEFAULT_NAMES = ["fast", "deep", "offline"];
const ROLES = [
  { name: "fast", label: "Fast" },
  { name: "deep", label: "Deep" },
] as const;
type Role = (typeof ROLES)[number];
const PURPOSE: Record<string, string> = {
  fast: "Everyday chat and drafts from links.",
  deep: "Harder questions and weekly digests.",
  offline: "Runs models on this computer.",
};

function profileBody(profile: ProfileView, changes: Partial<ProfileSaveInput>): ProfileSaveInput {
  if (!profile.provider) throw new Error("the profile is not set up");
  return {
    name: profile.name,
    provider: profile.provider,
    model: profile.model ?? "",
    base_url: profile.base_url ?? null,
    temperature: profile.temperature ?? null,
    max_tokens: profile.max_tokens ?? null,
    input_price_per_mtok: profile.input_price_per_mtok ?? null,
    cached_input_price_per_mtok: profile.cached_input_price_per_mtok ?? null,
    output_price_per_mtok: profile.output_price_per_mtok ?? null,
    window_size: profile.window_size ?? null,
    thinking: profile.thinking ?? null,
    can_read_images: profile.can_read_images_set ?? null,
    ...changes,
  };
}

function RoleControls({ role, profile }: { role: Role; profile: ProfileView }) {
  const client = useQueryClient();
  const provider = profile.provider ?? null;
  const configured = profile.source !== "none" && provider !== null;
  const catalog = useQuery({
    queryKey: [
      ...modelCatalogKey,
      "models-settings",
      profile.name,
      provider,
      profile.base_url ?? null,
      profile.key_set ?? false,
    ],
    queryFn: () => {
      if (!provider) return { models: [], key_set: false, message: null, key_rejected: false };
      return api.providerModels({ provider, base_url: profile.base_url ?? null });
    },
    enabled: configured,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (changes: Partial<ProfileSaveInput>) =>
      api.saveProfile(profileBody(profile, changes)),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
    },
  });

  const current = profile.model ?? "";
  const models = catalog.data?.models ?? [];
  const options =
    current && !models.some((m) => m.id === current)
      ? [{ id: current, label: current }, ...models]
      : models;
  const level = profile.thinking ?? null;
  const noOff = configured && profile.can_turn_thinking_off === false;
  const noteId = useId();
  const choices =
    level && !THINKING_CHOICES.some((choice) => choice.id === level)
      ? [...THINKING_CHOICES, { id: level, label: THINKING_LABELS[level] }]
      : THINKING_CHOICES;
  const catalogError = catalog.error
    ? toApiError(catalog.error).message
    : (catalog.data?.message ?? null);
  const error = save.error;

  return (
    <div className="who-controls">
      <select
        className="input"
        aria-label={`${role.label} model`}
        value={configured ? current : ""}
        disabled={!configured || save.isPending}
        onChange={(event) => {
          const next = event.target.value;
          if (configured && next && next !== current)
            save.mutate({ model: next, can_read_images: null });
        }}
      >
        {!configured && <option value="">Not set up yet</option>}
        {configured && options.length === 0 && <option value={current}>{current}</option>}
        {configured &&
          options.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
      </select>
      <fieldset className="thinking-pick" aria-label={`Thinking for ${role.label}`}>
        {choices.map((choice) => {
          const unavailable = noOff && choice.id === "off";
          return (
            <button
              key={choice.id}
              className="btn sm"
              type="button"
              aria-pressed={!unavailable && level === choice.id}
              aria-describedby={unavailable ? noteId : undefined}
              disabled={unavailable || !configured || save.isPending}
              onClick={() => {
                if (configured && choice.id !== level) save.mutate({ thinking: choice.id });
              }}
            >
              {choice.label}
            </button>
          );
        })}
      </fieldset>
      {noOff && (
        <p className="muted sm thinking-note" id={noteId}>
          {level === "off"
            ? "Saved as Off, but this model still thinks. Choose a level."
            : "This model can’t turn thinking off."}
        </p>
      )}
      {catalogError && (
        <p className="err purpose-err" role="alert">
          {catalogError}
        </p>
      )}
      {error && (
        <p className="err purpose-err" role="alert">
          {toApiError(error).message}
        </p>
      )}
    </div>
  );
}

function ProfileRow({
  profile,
  role,
  onEdit,
}: {
  profile: ProfileView;
  role: Role | null;
  onEdit: () => void;
}) {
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
  const purpose = PURPOSE[profile.name];
  return (
    <li className={role ? "item-row profile-row who-row" : "item-row profile-row who-row no-role"}>
      <div className="ir-main who-main">
        <span className="ir-name">
          {profile.name}
          {profile.source === "environment" && <span className="tag">from environment</span>}
        </span>
        {purpose && <span className="muted sm">{purpose}</span>}
        <span className="ir-desc">
          {configured
            ? `${providerLabel(profile.provider ?? null)} · ${profile.model}`
            : "Not set up"}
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
      {role && <RoleControls role={role} profile={profile} />}
      <span className="row-acts who-acts">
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
    <section className="profiles who" aria-labelledby="who-h">
      <div className="who-head">
        <div className="who-intro">
          <h3 id="who-h">
            <span className="step-num" aria-hidden="true">
              2.
            </span>{" "}
            Who does what
          </h3>
          <p className="muted sm">
            Agents ask for a profile by name; the model behind it is chosen here. More thinking is
            slower and uses more tokens.
          </p>
        </div>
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
      <ul className="item-list who-list" aria-label="Model profiles">
        {list.map((profile) => (
          <ProfileRow
            key={profile.name}
            profile={profile}
            role={ROLES.find((role) => role.name === profile.name) ?? null}
            onEdit={() => setEditing(profile)}
          />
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
