import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, type ProfileView } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { agentKeys, useProfiles } from "../agents/queries";
import { ProfileForm } from "./profile-form";
import { ProfilesPanel } from "./profiles-panel";
import { chatSettingsKey, modelCatalogKey, useChatSettings } from "./queries";
import "./models.css";

type ProviderId = NonNullable<ProfileView["provider"]>;

const PROVIDERS: ReadonlyArray<{ id: ProviderId; label: string; local?: boolean }> = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "google", label: "Google" },
  { id: "ollama", label: "Ollama", local: true },
];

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
              </div>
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

/** Settings: providers and keys, who does what, how much it thinks, and showing it. */
export function ModelsSettings() {
  return (
    <div className="models-settings">
      <header className="models-intro">
        <h2 className="models-title">Models</h2>
        <p className="muted">Connect a provider, then pick who does each job.</p>
      </header>
      <section className="models-section" aria-labelledby="providers-h">
        <h3 id="providers-h">
          <span className="step-num" aria-hidden="true">
            1.
          </span>{" "}
          Providers
        </h3>
        <Providers />
      </section>
      <ProfilesPanel />
      <ShowThinkingToggle />
      <p className="muted sm models-note">
        Keys are kept in the Windows password store, never in a file.
      </p>
    </div>
  );
}
