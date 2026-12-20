import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { api, type ProfileSaveInput, type ProfileView } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { agentKeys, useProfiles } from "../agents/queries";
import { ProfileForm } from "./profile-form";
import { chatSettingsKey, modelCatalogKey, useChatSettings } from "./queries";
import { THINKING_CHOICES, THINKING_LABELS } from "./thinking";
import "./models.css";

type ProviderId = NonNullable<ProfileView["provider"]>;

const PROVIDERS: ReadonlyArray<{ id: ProviderId; label: string; local?: boolean }> = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "google", label: "Google" },
  { id: "ollama", label: "Ollama", local: true },
];

const ROLES = [
  { name: "fast", label: "Fast", purpose: "Everyday chat and drafts from links" },
  { name: "deep", label: "Deep", purpose: "Harder questions and weekly digests" },
];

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

function Providers() {
  const client = useQueryClient();
  const toast = useToast();
  const profiles = useProfiles();
  const [editingKey, setEditingKey] = useState<ProviderId | null>(null);
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [connectingOllama, setConnectingOllama] = useState(false);

  const saveKey = useMutation({
    mutationFn: ({ provider, value }: { provider: ProviderId; value: string }) =>
      api.setKey(provider, value),
    onSuccess: async (_, { provider }) => {
      setEditingKey(null);
      setKey("");
      setKeyError(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: agentKeys.profiles }),
        client.invalidateQueries({ queryKey: modelCatalogKey }),
      ]);
      const label = PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
      toast(`Saved the ${label} key in the keychain`);
    },
    onError: (e) => setKeyError(toApiError(e).message),
  });

  const keys = profiles.data?.keys ?? {};

  function submitKey(event: FormEvent, provider: ProviderId) {
    event.preventDefault();
    const value = key.trim();
    if (!value) return;
    saveKey.mutate({ provider, value });
  }

  return (
    <>
      <ul className="provider-list" aria-label="Providers">
        {PROVIDERS.map((provider) => {
          const hasKey = keys[provider.id] === true;
          const editing = editingKey === provider.id;
          return (
            <li key={provider.id} className="provider-item">
              <div className="provider-line">
                <span className="provider-main">
                  <span className="provider-name">{provider.label}</span>
                  <span className="muted sm">
                    {provider.local
                      ? "Runs models on this computer, no key needed"
                      : hasKey
                        ? "Key saved"
                        : "No key yet"}
                  </span>
                </span>
                {!provider.local && hasKey && <span className="provider-badge">Connected</span>}
                {provider.local ? (
                  <button
                    className="btn sm provider-btn"
                    type="button"
                    aria-expanded={connectingOllama}
                    onClick={() => setConnectingOllama((open) => !open)}
                  >
                    {connectingOllama ? "Close" : "Connect"}
                  </button>
                ) : (
                  <button
                    className="btn sm provider-btn"
                    type="button"
                    aria-expanded={editing}
                    onClick={() => {
                      setEditingKey(editing ? null : provider.id);
                      setKey("");
                      setKeyError(null);
                    }}
                  >
                    {hasKey ? "Change key" : "Add key"}
                  </button>
                )}
              </div>
              {editing && (
                <form
                  className="provider-key"
                  aria-label={`${provider.label} key`}
                  onSubmit={(event) => submitKey(event, provider.id)}
                >
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={`${provider.label} API key`}
                    placeholder="Paste your key"
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                  <button
                    className="btn primary sm"
                    type="submit"
                    disabled={!key.trim() || saveKey.isPending}
                  >
                    {saveKey.isPending ? "Saving" : "Save key"}
                  </button>
                  <button
                    className="btn ghost sm"
                    type="button"
                    onClick={() => {
                      setEditingKey(null);
                      setKey("");
                      setKeyError(null);
                    }}
                  >
                    Cancel
                  </button>
                </form>
              )}
              {editing && keyError && (
                <p className="err" role="alert">
                  {keyError}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {connectingOllama && (
        <ProfileForm
          profile={null}
          initialProvider="ollama"
          onClose={() => setConnectingOllama(false)}
        />
      )}
    </>
  );
}

function PurposeRow({
  role,
  profile,
  loading,
}: {
  role: (typeof ROLES)[number];
  profile: ProfileView | undefined;
  loading: boolean;
}) {
  const client = useQueryClient();
  const selectId = useId();
  const provider = profile?.provider ?? null;
  const configured = Boolean(profile && profile.source !== "none" && profile.provider);
  const catalog = useQuery({
    queryKey: [
      ...modelCatalogKey,
      "models-settings",
      profile?.name ?? role.name,
      provider,
      profile?.base_url ?? null,
      profile?.key_set ?? false,
    ],
    queryFn: () => {
      if (!provider) return { models: [], key_set: false, message: null, key_rejected: false };
      return api.providerModels({ provider, base_url: profile?.base_url ?? null });
    },
    enabled: configured,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (changes: Partial<ProfileSaveInput>) => {
      if (!profile) throw new Error("the profile is not set up");
      return api.saveProfile(profileBody(profile, changes));
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: agentKeys.profiles });
    },
  });

  const current = profile?.model ?? "";
  const models = catalog.data?.models ?? [];
  const options =
    current && !models.some((m) => m.id === current)
      ? [{ id: current, label: current }, ...models]
      : models;
  const level = profile?.thinking ?? null;
  const choices =
    level && !THINKING_CHOICES.some((choice) => choice.id === level)
      ? [...THINKING_CHOICES, { id: level, label: THINKING_LABELS[level] }]
      : THINKING_CHOICES;
  const catalogError = catalog.error
    ? toApiError(catalog.error).message
    : (catalog.data?.message ?? null);
  const error = save.error;

  return (
    <div className="purpose-row">
      <label htmlFor={selectId}>
        <span className="purpose-name">{role.label}</span>
        <span className="muted sm">{role.purpose}</span>
      </label>
      <select
        id={selectId}
        className="input"
        value={configured ? current : ""}
        disabled={!configured || save.isPending}
        onChange={(event) => {
          const next = event.target.value;
          if (configured && next && next !== current)
            save.mutate({ model: next, can_read_images: null });
        }}
      >
        {!configured && <option value="">{loading ? "Loading profiles" : "Not set up yet"}</option>}
        {configured && options.length === 0 && <option value={current}>{current}</option>}
        {configured &&
          options.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
      </select>
      {catalogError && (
        <p className="err purpose-err" role="alert">
          {catalogError}
        </p>
      )}
      <span className="thinking-label">
        <span className="purpose-name">Thinking</span>
        <span className="muted sm">More thinking is slower and uses more tokens.</span>
      </span>
      <fieldset className="thinking-pick" aria-label={`Thinking for ${role.label}`}>
        {choices.map((choice) => (
          <button
            key={choice.id}
            className="btn sm"
            type="button"
            aria-pressed={level === choice.id}
            disabled={!configured || save.isPending}
            onClick={() => {
              if (configured && choice.id !== level) save.mutate({ thinking: choice.id });
            }}
          >
            {choice.label}
          </button>
        ))}
      </fieldset>
      {error && (
        <p className="err purpose-err" role="alert">
          {toApiError(error).message}
        </p>
      )}
    </div>
  );
}

function ShowThinkingToggle() {
  const client = useQueryClient();
  const settings = useChatSettings();
  const save = useMutation({
    mutationFn: api.setChatSettings,
    onSuccess: (data) => {
      client.setQueryData(chatSettingsKey, data);
    },
  });
  const checked = settings.data?.show_thinking ?? true;
  const error = settings.error ?? save.error;
  return (
    <>
      <div className="show-thinking-panel">
        <label htmlFor="show-thinking" className="show-thinking-label">
          <span className="purpose-name">Show its thinking in chat</span>
          <span className="muted sm">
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
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
    </>
  );
}

/** Settings: providers and keys, which profile does what, how much it thinks, and showing it. */
export function ModelsSettings() {
  const profiles = useProfiles();
  return (
    <div className="models-settings">
      <header className="models-intro">
        <h2 className="models-title">Models</h2>
        <p className="muted">
          Choose who answers you. Keys are kept in the Windows password store, never in a file.
        </p>
      </header>
      <section aria-labelledby="providers-h">
        <h3 id="providers-h">Providers</h3>
        <Providers />
      </section>
      <section aria-labelledby="roles-h">
        <h3 id="roles-h">Which model does what</h3>
        <div className="purpose-list">
          {ROLES.map((role) => (
            <PurposeRow
              key={role.name}
              role={role}
              profile={profiles.data?.profiles.find((p) => p.name === role.name)}
              loading={profiles.isPending}
            />
          ))}
        </div>
      </section>
      <ShowThinkingToggle />
    </div>
  );
}
