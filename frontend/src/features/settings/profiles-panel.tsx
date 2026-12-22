import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, type ProfileTestOutput, type ProfileView } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import "../agents/agents.css";
import { agentKeys, useProfiles } from "../agents/queries";
import { chatKeys, useChatSettings } from "../chat/queries";
import { ProfileForm, providerLabel } from "./profile-form";
import "./models.css";

type Provider = NonNullable<ProfileView["provider"]>;
type Thinking = NonNullable<ProfileView["thinking"]>;

const DEFAULT_NAMES = ["fast", "deep", "offline"];
const PURPOSE: Record<string, string> = {
  fast: "Quick answers and the Distiller.",
  deep: "Slower, careful work.",
  offline: "A model on this computer.",
};

const PROVIDERS: ReadonlyArray<{ id: Provider; label: string; local?: boolean }> = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "google", label: "Google" },
  { id: "ollama", label: "Ollama", local: true },
];

const PURPOSES: ReadonlyArray<{ name: string; label: string; blurb: string }> = [
  { name: "fast", label: "Fast", blurb: "Everyday chat and drafts from links" },
  { name: "deep", label: "Deep", blurb: "Harder questions and weekly digests" },
];

const THINKING_LEVELS: ReadonlyArray<{ id: Thinking; label: string }> = [
  { id: "off", label: "Off" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

function defaultThinking(profile: ProfileView): Thinking {
  return profile.name === "deep" ? "medium" : "low";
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

function ProvidersSection({
  profiles,
  onConnect,
}: {
  profiles: ProfileView[];
  onConnect: (profile: ProfileView | null) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [active, setActive] = useState<Provider | null>(null);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReadonlySet<Provider>>(new Set());

  const save = useMutation({
    mutationFn: ({ provider, value }: { provider: Provider; value: string }) =>
      api.setKey(provider, value),
    onSuccess: async (_, { provider }) => {
      setSaved((now) => new Set(now).add(provider));
      setActive(null);
      setKey("");
      setError(null);
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
      toast(`Saved the ${providerLabel(provider)} key`);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function openKey(provider: Provider) {
    setActive(provider);
    setKey("");
    setError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (active && key.trim()) save.mutate({ provider: active, value: key.trim() });
  }

  return (
    <section className="models-section" aria-labelledby="providers-h">
      <h3 className="models-h" id="providers-h">
        Providers
      </h3>
      <ul className="models-card provider-list">
        {PROVIDERS.map((provider) => {
          const keySet =
            saved.has(provider.id) || profiles.some((p) => p.provider === provider.id && p.key_set);
          const description = provider.local
            ? "Runs models on this computer, no key needed"
            : keySet
              ? "Key saved"
              : "No key yet";
          return (
            <li className="provider-row" key={provider.id}>
              <div className="provider-main">
                <span className="provider-text">
                  <span className="provider-name">{provider.label}</span>
                  <span className="provider-desc">{description}</span>
                </span>
                {keySet && !provider.local && <span className="tag ok">Connected</span>}
                <button
                  className="btn sm provider-act"
                  type="button"
                  onClick={() => {
                    if (provider.local) {
                      onConnect(profiles.find((p) => p.name === "offline") ?? null);
                    } else {
                      openKey(provider.id);
                    }
                  }}
                >
                  {provider.local ? "Connect" : keySet ? "Change key" : "Add key"}
                </button>
              </div>
              {active === provider.id && (
                <form
                  className="provider-key-form"
                  onSubmit={submit}
                  aria-label={`Enter a key for ${provider.label}`}
                >
                  <div className="field">
                    <label htmlFor={`provider-key-${provider.id}`}>{provider.label} API key</label>
                    <input
                      id={`provider-key-${provider.id}`}
                      className="input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={key}
                      placeholder="Paste your key"
                      onChange={(event) => setKey(event.target.value)}
                    />
                  </div>
                  <div className="provider-key-acts">
                    <button
                      className="btn sm primary"
                      type="submit"
                      disabled={!key.trim() || save.isPending}
                    >
                      Save key
                    </button>
                    <button
                      className="btn sm ghost"
                      type="button"
                      onClick={() => {
                        setActive(null);
                        setKey("");
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                  {error && (
                    <p className="err" role="alert">
                      {error}
                    </p>
                  )}
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PurposeRow({
  profile,
  label,
  blurb,
}: {
  profile: ProfileView | undefined;
  label: string;
  blurb: string;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const configured = profile != null && profile.source !== "none" && profile.provider != null;
  const catalog = useQuery({
    queryKey: ["model-catalog", "purpose", profile?.name, profile?.provider, profile?.base_url],
    queryFn: () =>
      api.providerModels({
        provider: profile?.provider as Provider,
        base_url: profile?.base_url ?? null,
        key: null,
      }),
    enabled: configured,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (changes: { model?: string; thinking?: Thinking }) => {
      if (!profile?.provider || !profile.model) throw new Error("This profile is not set up.");
      return api.saveProfile({
        name: profile.name,
        provider: profile.provider,
        model: changes.model ?? profile.model,
        base_url: profile.base_url,
        temperature: profile.temperature,
        max_tokens: profile.max_tokens,
        thinking: "thinking" in changes ? changes.thinking : (profile.thinking ?? null),
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
      toast(`Saved the ${label} profile`);
    },
    onError: (e) => toast(toApiError(e).message),
  });
  const models = catalog.data?.models ?? [];
  const currentModel = profile?.model ?? "";
  const options =
    currentModel && !models.some((m) => m.id === currentModel)
      ? [{ id: currentModel, label: currentModel }, ...models]
      : models;
  const selected = profile?.thinking ?? (profile ? defaultThinking(profile) : "low");
  return (
    <div className="purpose-row">
      <label htmlFor={`purpose-${profile?.name ?? label}`}>
        <span className="purpose-name">{label}</span>
        <span className="purpose-blurb">{blurb}</span>
      </label>
      <select
        id={`purpose-${profile?.name ?? label}`}
        className="input"
        value={currentModel}
        disabled={!configured || save.isPending}
        aria-busy={catalog.isFetching}
        onChange={(event) => save.mutate({ model: event.target.value })}
      >
        {!configured && <option value="">Set up a model below</option>}
        {configured && currentModel === "" && <option value="">Choose a model</option>}
        {options.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </select>
      <div className="thinking-copy">
        <span className="purpose-name">Thinking</span>
        <span className="purpose-blurb">More thinking is slower and uses more tokens.</span>
      </div>
      <fieldset className="thinking-levels" aria-label={`Thinking for ${label}`}>
        {THINKING_LEVELS.map((level) => {
          const blockedOff =
            level.id === "off" && profile != null && profile.can_turn_thinking_off === false;
          return (
            <button
              key={level.id}
              type="button"
              aria-pressed={selected === level.id}
              disabled={!configured || save.isPending || blockedOff}
              title={
                blockedOff ? "This model cannot turn thinking off; choose a level." : undefined
              }
              onClick={() => save.mutate({ thinking: level.id })}
            >
              {level.label}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}

function PurposesSection({ profiles }: { profiles: ProfileView[] }) {
  return (
    <section className="models-section" aria-labelledby="purposes-h">
      <h3 className="models-h" id="purposes-h">
        Which model does what
      </h3>
      <div className="models-card purpose-list">
        {PURPOSES.map((purpose) => (
          <PurposeRow
            key={purpose.name}
            profile={profiles.find((p) => p.name === purpose.name)}
            label={purpose.label}
            blurb={purpose.blurb}
          />
        ))}
      </div>
    </section>
  );
}

function ShowThinkingCard() {
  const client = useQueryClient();
  const toast = useToast();
  const settings = useChatSettings();
  const save = useMutation({
    mutationFn: (show_thinking: boolean) => api.setChatSetting(show_thinking),
    onSuccess: (data) => {
      client.setQueryData(chatKeys.settings, data);
      toast(data.show_thinking ? "Thinking shows in chat" : "Thinking is hidden in chat");
    },
    onError: (e) => toast(toApiError(e).message),
  });
  const checked = settings.data?.show_thinking ?? true;
  return (
    <div className="models-card show-thinking">
      <label htmlFor="show-thinking">
        <span className="purpose-name">Show its thinking in chat</span>
        <span className="purpose-blurb">
          Streams a summary while it works. Some models don't share their thinking; then you see
          only the tools it used.
        </span>
      </label>
      <input
        id="show-thinking"
        type="checkbox"
        checked={checked}
        disabled={!settings.data || save.isPending}
        onChange={(event) => save.mutate(event.target.checked)}
      />
    </div>
  );
}

/** Settings: providers, which model each profile uses, thinking, and keys in the keychain. */
export function ProfilesPanel() {
  const profiles = useProfiles();
  const [editing, setEditing] = useState<{
    profile: ProfileView | null;
    defaultProvider?: Provider;
  } | null>(null);
  const list = profiles.data?.profiles ?? [];
  return (
    <div className="models-settings">
      <ProvidersSection
        profiles={list}
        onConnect={(profile) => setEditing({ profile, defaultProvider: "ollama" })}
      />
      <PurposesSection profiles={list} />
      <ShowThinkingCard />
      <section className="profiles" aria-labelledby="profiles-h">
        <div className="view-h">
          <h2 className="sec-h" id="profiles-h">
            Model profiles
          </h2>
          <span className="muted">
            Agents ask for a profile by name; the model behind it is chosen here.
          </span>
          <div className="view-acts">
            <button className="btn sm" type="button" onClick={() => setEditing({ profile: null })}>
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
            <ProfileRow
              key={profile.name}
              profile={profile}
              onEdit={() => setEditing({ profile })}
            />
          ))}
        </ul>
        {editing && (
          <ProfileForm
            key={editing.profile ? editing.profile.name : "new"}
            profile={editing.profile}
            defaultProvider={editing.defaultProvider}
            onClose={() => setEditing(null)}
          />
        )}
      </section>
    </div>
  );
}
