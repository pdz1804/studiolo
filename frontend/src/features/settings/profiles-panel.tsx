import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { api, type ProfileTestOutput, type ProfileView } from "../../api/actions";
import { toApiError } from "../../api/client";
import { DiscardPrompt, useDirtyGuard } from "../../ui/dirty-guard";
import { useToast } from "../../ui/toast";
import "../agents/agents.css";
import { agentKeys, useProfiles } from "../agents/queries";

type Provider = NonNullable<ProfileView["provider"]>;

const PROVIDERS: ReadonlyArray<{ id: Provider; label: string; modelHint: string }> = [
  { id: "anthropic", label: "Anthropic", modelHint: "for example claude-sonnet-4-5" },
  { id: "openai", label: "OpenAI", modelHint: "for example gpt-4.1-mini" },
  { id: "google", label: "Google", modelHint: "for example gemini-2.5-flash" },
  { id: "ollama", label: "Ollama (on this computer)", modelHint: "for example llama3.2" },
  {
    id: "openai_compatible",
    label: "OpenAI-compatible server",
    modelHint: "the model id your server lists",
  },
];

const DEFAULT_NAMES = ["fast", "deep", "offline"];
const PURPOSE: Record<string, string> = {
  fast: "Quick answers and the Distiller.",
  deep: "Slower, careful work.",
  offline: "A model on this computer.",
};

function providerLabel(provider: string | null): string {
  return PROVIDERS.find((p) => p.id === provider)?.label ?? "Not set up";
}

type FormProps = {
  /** The profile being edited, or null when adding a new one. */
  profile: ProfileView | null;
  onClose: () => void;
};

function ProfileForm({ profile, onClose }: FormProps) {
  const client = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const initial = {
    name: profile?.name ?? "",
    provider: (profile?.provider ?? "openai") as Provider,
    model: profile?.model ?? "",
    baseUrl: profile?.base_url ?? "",
    temperature: profile?.temperature == null ? "" : String(profile.temperature),
    maxTokens: profile?.max_tokens == null ? "" : String(profile.max_tokens),
  };
  const [name, setName] = useState(initial.name);
  const [provider, setProvider] = useState<Provider>(initial.provider);
  const [model, setModel] = useState(initial.model);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [temperature, setTemperature] = useState(initial.temperature);
  const [maxTokens, setMaxTokens] = useState(initial.maxTokens);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const dirty =
    key !== "" ||
    name !== initial.name ||
    provider !== initial.provider ||
    model !== initial.model ||
    baseUrl !== initial.baseUrl ||
    temperature !== initial.temperature ||
    maxTokens !== initial.maxTokens;
  const guard = useDirtyGuard(dirty);
  const meta = PROVIDERS.find((p) => p.id === provider);
  const keyless = provider === "ollama";
  // A key belongs to a provider, so ask the list about the provider chosen right now, not the one
  // this profile was saved with.
  const all = useProfiles();
  const keySet = (all.data?.profiles ?? []).some((p) => p.provider === provider && p.key_set);

  const save = useMutation({
    mutationFn: async () => {
      const saved = await api.saveProfile({
        name,
        provider,
        model: model.trim(),
        base_url: baseUrl.trim() || null,
        temperature: temperature.trim() === "" ? null : Number(temperature),
        max_tokens: maxTokens.trim() === "" ? null : Number(maxTokens),
      });
      // The key goes straight to the OS keychain and is never kept in this form afterwards.
      if (key.trim()) await api.setKey(provider, key.trim());
      return saved;
    },
    onSuccess: async (saved) => {
      guard.allowLeave();
      setKey("");
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
      toast(`Saved the ${saved.name} profile${key.trim() ? " and its key" : ""}`);
      onClose();
    },
    onError: (e) => setError(toApiError(e).message),
  });

  const clearKey = useMutation({
    mutationFn: () => api.clearKey(provider),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
      toast(`Removed the ${providerLabel(provider)} key from the keychain`);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!model.trim()) {
      setError("Choose a model id.");
      return;
    }
    setError(null);
    save.mutate();
  }

  return (
    <form
      className="form agent-panel"
      onSubmit={submit}
      aria-label={profile ? `Edit the ${profile.name} profile` : "New model profile"}
    >
      <h2>{profile ? `Edit ${profile.name}` : "New profile"}</h2>
      <DiscardPrompt guard={guard} />
      {!profile && (
        <div className="field">
          <label htmlFor={`${formId}-name`}>Name</label>
          <input
            id={`${formId}-name`}
            className="input"
            value={name}
            maxLength={32}
            placeholder="for example study-buddy"
            required
            onChange={(event) => setName(event.target.value.toLowerCase())}
          />
          <span className="muted sm">Lowercase letters, digits and dashes.</span>
        </div>
      )}
      <div className="field two">
        <div>
          <label htmlFor={`${formId}-provider`}>Provider</label>
          <select
            id={`${formId}-provider`}
            className="input"
            value={provider}
            onChange={(event) => setProvider(event.target.value as Provider)}
          >
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${formId}-model`}>Model id</label>
          <input
            id={`${formId}-model`}
            className="input"
            value={model}
            maxLength={200}
            required
            aria-describedby={`${formId}-model-hint`}
            onChange={(event) => setModel(event.target.value)}
          />
          <span className="muted sm" id={`${formId}-model-hint`}>
            {meta?.modelHint}
          </span>
        </div>
      </div>
      {(provider === "openai_compatible" || provider === "ollama" || provider === "openai") && (
        <div className="field">
          <label htmlFor={`${formId}-url`}>
            Base URL{provider === "openai_compatible" ? "" : " (optional)"}
          </label>
          <input
            id={`${formId}-url`}
            className="input"
            type="url"
            value={baseUrl}
            placeholder={provider === "ollama" ? "http://localhost:11434/v1" : "https://"}
            aria-describedby={baseUrl.trim() && !keyless ? `${formId}-url-hint` : undefined}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
          {baseUrl.trim() && !keyless && (
            <span className="muted sm" id={`${formId}-url-hint`}>
              Your key is sent to this address with every request. Use only an address you trust.
            </span>
          )}
        </div>
      )}
      <div className="field two">
        <div>
          <label htmlFor={`${formId}-temp`}>Temperature (optional)</label>
          <input
            id={`${formId}-temp`}
            className="input"
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={temperature}
            onChange={(event) => setTemperature(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-max`}>Max tokens (optional)</label>
          <input
            id={`${formId}-max`}
            className="input"
            type="number"
            min={1}
            step={1}
            value={maxTokens}
            onChange={(event) => setMaxTokens(event.target.value)}
          />
        </div>
      </div>
      {keyless ? (
        <p className="muted sm">No key needed. Ollama runs on this computer.</p>
      ) : (
        <div className="field">
          <label htmlFor={`${formId}-key`}>
            API key{keySet ? " (set: paste a new one to replace it)" : ""}
          </label>
          <input
            id={`${formId}-key`}
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={keySet ? "Key set ✓" : "Paste your key"}
            aria-describedby={`${formId}-key-hint`}
            onChange={(event) => setKey(event.target.value)}
          />
          <span className="muted sm" id={`${formId}-key-hint`}>
            Stored in your operating system's keychain, shared by every profile of this provider. It
            is never saved in Studiolo's files and never shown again.
          </span>
          {keySet && (
            <span>
              <button
                className="btn ghost sm danger-txt"
                type="button"
                disabled={clearKey.isPending}
                onClick={() => clearKey.mutate()}
              >
                Remove the {providerLabel(provider)} key
              </button>
            </span>
          )}
        </div>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="form-acts">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          Save profile
        </button>
        <button className="btn ghost" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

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
