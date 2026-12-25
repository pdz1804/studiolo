import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ClipboardEvent,
  type FormEvent,
  type InvalidEvent,
  type KeyboardEvent,
  useId,
  useState,
} from "react";
import { api, type ProfileView } from "../../api/actions";
import { ApiError, toApiError } from "../../api/client";
import { DiscardPrompt, useDirtyGuard } from "../../ui/dirty-guard";
import { useToast } from "../../ui/toast";
import { agentKeys, useProfiles } from "../agents/queries";
import { modelCatalogKey } from "./queries";
import { ALL_THINKING_LEVELS, THINKING_LABELS, type ThinkingLevel } from "./thinking";

type Provider = NonNullable<ProfileView["provider"]>;

const PROVIDERS: ReadonlyArray<{ id: Provider; label: string }> = [
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI" },
  { id: "google", label: "Google" },
  { id: "ollama", label: "Ollama (on this computer)" },
  { id: "openai_compatible", label: "OpenAI-compatible server" },
];

/** The owner's answer to "Can read images"; automatic leaves it to the server. */
type Images = "auto" | "yes" | "no";

function imagesChoice(set: boolean | null | undefined): Images {
  return set == null ? "auto" : set ? "yes" : "no";
}

const KEY_REJECTED = "This key was not saved, because the provider rejected it. Paste another one.";

export function providerLabel(provider: string | null): string {
  return PROVIDERS.find((p) => p.id === provider)?.label ?? "Not set up";
}

/** The browser cannot focus a wrong value inside a closed section, so open it first. */
function reveal(event: InvalidEvent<HTMLInputElement>) {
  event.currentTarget.closest("details")?.setAttribute("open", "");
}

type Props = {
  /** The profile being edited, or null when adding a new one. */
  profile: ProfileView | null;
  /** The provider a new profile starts on when the owner arrived from that provider. */
  initialProvider?: Provider;
  onClose: () => void;
};

/** Set up one profile: choose a provider, paste a key, choose a model from the provider's list. */
export function ProfileForm({ profile, onClose, initialProvider = "openai" }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const initial = {
    name: profile?.name ?? "",
    provider: (profile?.provider ?? initialProvider) as Provider,
    model: profile?.model ?? "",
    baseUrl: profile?.base_url ?? "",
    temperature: profile?.temperature == null ? "" : String(profile.temperature),
    maxTokens: profile?.max_tokens == null ? "" : String(profile.max_tokens),
    inputPrice: profile?.input_price_per_mtok == null ? "" : String(profile.input_price_per_mtok),
    cachedPrice:
      profile?.cached_input_price_per_mtok == null
        ? ""
        : String(profile.cached_input_price_per_mtok),
    outputPrice:
      profile?.output_price_per_mtok == null ? "" : String(profile.output_price_per_mtok),
    windowSize: profile?.window_size == null ? "" : String(profile.window_size),
    thinking: (profile?.thinking ?? "") as ThinkingLevel | "",
    images: imagesChoice(profile?.can_read_images_set),
  };
  const [name, setName] = useState(initial.name);
  const [provider, setProvider] = useState<Provider>(initial.provider);
  const [model, setModel] = useState(initial.model);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [temperature, setTemperature] = useState(initial.temperature);
  const [maxTokens, setMaxTokens] = useState(initial.maxTokens);
  const [inputPrice, setInputPrice] = useState(initial.inputPrice);
  const [cachedPrice, setCachedPrice] = useState(initial.cachedPrice);
  const [outputPrice, setOutputPrice] = useState(initial.outputPrice);
  const [windowSize, setWindowSize] = useState(initial.windowSize);
  const [thinking, setThinking] = useState<ThinkingLevel | "">(initial.thinking);
  const [images, setImages] = useState<Images>(initial.images);
  const [key, setKey] = useState("");
  const [typingModel, setTypingModel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the model list was last asked with. Typing in the key or address fields does not change
  // it, so a half-typed key is never sent anywhere.
  const [asked, setAsked] = useState({
    provider: initial.provider,
    baseUrl: initial.baseUrl,
    key: "",
    attempt: 0,
  });

  const dirty =
    key !== "" ||
    name !== initial.name ||
    provider !== initial.provider ||
    model !== initial.model ||
    baseUrl !== initial.baseUrl ||
    temperature !== initial.temperature ||
    maxTokens !== initial.maxTokens ||
    inputPrice !== initial.inputPrice ||
    cachedPrice !== initial.cachedPrice ||
    outputPrice !== initial.outputPrice ||
    windowSize !== initial.windowSize ||
    thinking !== initial.thinking ||
    images !== initial.images;
  const guard = useDirtyGuard(dirty);

  const keyless = provider === "ollama";
  const ownServer = provider === "openai_compatible";
  const url = baseUrl.trim();
  const typedKey = key.trim();
  // The server's answer is about the saved model only; a changed one is checked on save.
  const noOff =
    profile?.can_turn_thinking_off === false &&
    provider === initial.provider &&
    model.trim() === initial.model &&
    url === initial.baseUrl;

  const catalog = useQuery({
    // The attempt number stands in for the key, which must not end up in the query cache's keys.
    queryKey: ["model-catalog", formId, asked.provider, asked.baseUrl, asked.attempt],
    queryFn: () =>
      api.providerModels({
        provider: asked.provider,
        base_url: asked.baseUrl || null,
        key: asked.key || null,
      }),
    enabled: asked.provider !== "openai_compatible" || asked.baseUrl !== "",
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const current = asked.baseUrl === url && asked.key === typedKey;
  const answer = current ? catalog.data : undefined;
  const loading = current && catalog.isFetching;
  const problem = current
    ? catalog.error
      ? toApiError(catalog.error).message
      : answer?.message
    : undefined;
  const models = answer?.models ?? [];

  // The list's answer knows about the keychain itself; until it arrives, another profile of the
  // same provider may already tell.
  const saved = useProfiles();
  const keySet =
    catalog.data?.key_set ??
    (saved.data?.profiles ?? []).some((p) => p.provider === provider && p.key_set);
  // A server at another address may work without a key. Google is always called at its own address.
  const ownAddress = url !== "" && provider !== "google";
  const canAsk = ownServer ? url !== "" : keyless || keySet || typedKey !== "" || ownAddress;
  const cameBackEmpty = answer != null && !problem && models.length === 0 && canAsk;

  function ask(next: { provider?: Provider; baseUrl?: string; key?: string } = {}) {
    setAsked((last) => ({
      provider,
      baseUrl: url,
      key: typedKey,
      ...next,
      attempt: last.attempt + 1,
    }));
  }

  /** A choice about images belongs to one model of one provider, so it goes when either does. */
  function chooseModel(next: string, from: Provider = provider) {
    setModel(next);
    const same = from === initial.provider && next.trim() === initial.model;
    setImages(same ? initial.images : "auto");
  }

  function chooseProvider(next: Provider) {
    // A key, an address and a model all belong to one provider, so none of them carries over.
    const back = next === initial.provider;
    const nextUrl = back ? initial.baseUrl : "";
    setProvider(next);
    chooseModel(back ? initial.model : "", next);
    setBaseUrl(nextUrl);
    setKey("");
    setTypingModel(false);
    setError(null);
    ask({ provider: next, baseUrl: nextUrl, key: "" });
  }

  /** Pasting is how keys arrive, so load the list right away with the value the field will hold. */
  function pasteKey(event: ClipboardEvent<HTMLInputElement>) {
    if (ownServer && !url) return;
    const field = event.currentTarget;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    const pasted = event.clipboardData.getData("text");
    const whole = (field.value.slice(0, start) + pasted + field.value.slice(end)).trim();
    if (whole) ask({ key: whole });
  }

  /** Enter loads the list first; once it is loaded, Enter saves as usual. */
  function enterLoadsModels(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || current || !canAsk) return;
    event.preventDefault();
    ask();
  }

  const save = useMutation({
    mutationFn: async () => {
      // Save can be pressed before the list has answered for this key, so check the key first.
      if (typedKey && !answer) {
        const checked = await api.providerModels({
          provider,
          base_url: url || null,
          key: typedKey,
        });
        if (checked.key_rejected) throw new ApiError("invalid_input", KEY_REJECTED, 0);
      }
      const result = await api.saveProfile({
        name,
        provider,
        model: model.trim(),
        base_url: url || null,
        temperature: temperature.trim() === "" ? null : Number(temperature),
        max_tokens: maxTokens.trim() === "" ? null : Number(maxTokens),
        input_price_per_mtok: inputPrice.trim() === "" ? null : Number(inputPrice),
        cached_input_price_per_mtok: cachedPrice.trim() === "" ? null : Number(cachedPrice),
        output_price_per_mtok: outputPrice.trim() === "" ? null : Number(outputPrice),
        window_size: windowSize.trim() === "" ? null : Number(windowSize),
        thinking: thinking === "" ? null : thinking,
        can_read_images: images === "auto" ? null : images === "yes",
      });
      // The key goes straight to the OS keychain and is never kept in this form afterwards.
      if (typedKey) await api.setKey(provider, typedKey);
      return result;
    },
    onSuccess: async (result) => {
      guard.allowLeave();
      setKey("");
      await Promise.all([
        client.invalidateQueries({ queryKey: agentKeys.profiles }),
        ...(typedKey ? [client.invalidateQueries({ queryKey: modelCatalogKey })] : []),
      ]);
      toast(`Saved the ${result.name} profile${typedKey ? " and its key" : ""}`);
      onClose();
    },
    onError: (e) => setError(toApiError(e).message),
  });

  const clearKey = useMutation({
    mutationFn: () => api.clearKey(provider),
    onSuccess: async () => {
      ask();
      await Promise.all([
        client.invalidateQueries({ queryKey: agentKeys.profiles }),
        client.invalidateQueries({ queryKey: modelCatalogKey }),
      ]);
      toast(`Removed the ${providerLabel(provider)} key from the keychain`);
    },
    onError: (e) => setError(toApiError(e).message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ownServer && !url) {
      setError("Enter your server's address.");
      return;
    }
    if (typedKey && answer?.key_rejected) {
      setError(KEY_REJECTED);
      return;
    }
    if (!model.trim()) {
      setError("Choose a model.");
      return;
    }
    setError(null);
    save.mutate();
  }

  // What "automatic" means is only known for the profile exactly as the server last saw it.
  const asSaved =
    profile?.can_read_images_set == null &&
    provider === initial.provider &&
    model.trim() === initial.model &&
    baseUrl === initial.baseUrl;
  const automatic =
    asSaved && profile?.provider
      ? `Automatic (${profile.can_read_images ? "yes" : "no"})`
      : "Automatic";

  const placeholder = loading
    ? "Loading models"
    : models.length > 0
      ? "Choose a model"
      : ownServer && !url
        ? "Enter your server's address first"
        : canAsk
          ? "No models loaded"
          : "Paste your key first";
  // Keep the saved model choosable even when the provider no longer lists it, or is offline.
  const options =
    model && !models.some((m) => m.id === model)
      ? [{ id: model, label: model }, ...models]
      : models;

  const baseUrlField = (
    <div className="field">
      <label htmlFor={`${formId}-url`}>{ownServer ? "Server address" : "Base URL"}</label>
      <input
        id={`${formId}-url`}
        className="input"
        type="url"
        value={baseUrl}
        placeholder={keyless ? "http://localhost:11434/v1" : "https://"}
        aria-describedby={url && !keyless ? `${formId}-url-hint` : undefined}
        onInvalid={reveal}
        onChange={(event) => setBaseUrl(event.target.value)}
      />
      {url && !keyless && (
        <span className="muted sm" id={`${formId}-url-hint`}>
          Your key is sent to this address with every request. Use only an address you trust.
        </span>
      )}
    </div>
  );

  const typeModelButton = (
    <span>
      <button className="btn ghost sm" type="button" onClick={() => setTypingModel(true)}>
        Type a model id instead
      </button>
    </span>
  );
  const listFailed = Boolean(problem) || cameBackEmpty;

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

      <div className="field">
        <label htmlFor={`${formId}-provider`}>Provider</label>
        <select
          id={`${formId}-provider`}
          className="input"
          value={provider}
          onChange={(event) => chooseProvider(event.target.value as Provider)}
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {ownServer && baseUrlField}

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
            onPaste={pasteKey}
            onKeyDown={enterLoadsModels}
            onChange={(event) => setKey(event.target.value)}
          />
          <span className="muted sm" id={`${formId}-key-hint`}>
            Saved in your computer's keychain when you save the profile, and never shown again.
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

      {typingModel ? (
        <div className="field">
          <label htmlFor={`${formId}-model`}>Model id</label>
          <input
            id={`${formId}-model`}
            className="input"
            value={model}
            maxLength={200}
            onChange={(event) => chooseModel(event.target.value)}
          />
          <span>
            <button className="btn ghost sm" type="button" onClick={() => setTypingModel(false)}>
              Choose from the list
            </button>
          </span>
        </div>
      ) : (
        <div className="field">
          <label htmlFor={`${formId}-model`}>Model</label>
          <div className="model-pick">
            <select
              id={`${formId}-model`}
              className="input"
              value={model}
              disabled={options.length === 0}
              aria-busy={loading}
              onChange={(event) => chooseModel(event.target.value)}
            >
              <option value="" disabled>
                {placeholder}
              </option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            {canAsk && !loading && (!current || listFailed) && (
              <button className="btn" type="button" onClick={() => ask()}>
                {current ? "Try again" : "Load models"}
              </button>
            )}
          </div>
          {problem && (
            <p className="err" role="alert">
              {problem}
            </p>
          )}
          {cameBackEmpty && !loading && (
            <p className="muted sm">
              {keyless
                ? "Ollama has no models yet. Download one first, for example: ollama pull llama3.2"
                : "The provider returned no models for chat."}
            </p>
          )}
          {listFailed && !loading && typeModelButton}
        </div>
      )}

      <div className="field">
        <label htmlFor={`${formId}-images`}>Can read images</label>
        <select
          id={`${formId}-images`}
          className="input"
          value={images}
          aria-describedby={`${formId}-images-hint`}
          onChange={(event) => setImages(event.target.value as Images)}
        >
          <option value="auto">{automatic}</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
        <span className="muted sm" id={`${formId}-images-hint`}>
          Automatic says yes only for hosted models the app knows can see images. For any other
          model, choose Yes if it can.
        </span>
      </div>

      <details
        className="more-options"
        open={
          initial.temperature !== "" ||
          initial.maxTokens !== "" ||
          initial.inputPrice !== "" ||
          initial.cachedPrice !== "" ||
          initial.outputPrice !== "" ||
          initial.windowSize !== "" ||
          initial.thinking !== ""
        }
      >
        <summary>More options</summary>
        <div className="more-options-body">
          {(keyless || provider === "openai") && baseUrlField}
          <div className="field">
            <label htmlFor={`${formId}-thinking`}>Thinking</label>
            <select
              id={`${formId}-thinking`}
              className="input"
              value={thinking}
              aria-describedby={`${formId}-thinking-hint`}
              onChange={(event) => setThinking(event.target.value as ThinkingLevel | "")}
            >
              <option value="">Provider default</option>
              {ALL_THINKING_LEVELS.map((level) => {
                const unavailable = noOff && level === "off";
                // A saved "off" stays listed, so the field still shows what is stored.
                if (unavailable && thinking !== "off") return null;
                return (
                  <option key={level} value={level} disabled={unavailable}>
                    {unavailable ? "Off (this model still thinks)" : THINKING_LABELS[level]}
                  </option>
                );
              })}
            </select>
            <span className="muted sm" id={`${formId}-thinking-hint`}>
              More thinking is slower and uses more tokens.
            </span>
          </div>
          <div className="field two">
            <div>
              <label htmlFor={`${formId}-temp`}>Temperature</label>
              <input
                id={`${formId}-temp`}
                className="input"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onInvalid={reveal}
                onChange={(event) => setTemperature(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`${formId}-max`}>Max tokens</label>
              <input
                id={`${formId}-max`}
                className="input"
                type="number"
                min={1}
                step={1}
                value={maxTokens}
                onInvalid={reveal}
                onChange={(event) => setMaxTokens(event.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${formId}-input-price`}>Input price</label>
            <input
              id={`${formId}-input-price`}
              className="input"
              type="number"
              min={0}
              step="any"
              value={inputPrice}
              aria-describedby={`${formId}-price-hint`}
              onInvalid={reveal}
              onChange={(event) => setInputPrice(event.target.value)}
            />
            <span className="muted sm" id={`${formId}-price-hint`}>
              US dollars per million tokens. Set input and output together; cached is optional.
            </span>
          </div>
          <div className="field two">
            <div>
              <label htmlFor={`${formId}-cached-price`}>Cached price</label>
              <input
                id={`${formId}-cached-price`}
                className="input"
                type="number"
                min={0}
                step="any"
                value={cachedPrice}
                onInvalid={reveal}
                onChange={(event) => setCachedPrice(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`${formId}-output-price`}>Output price</label>
              <input
                id={`${formId}-output-price`}
                className="input"
                type="number"
                min={0}
                step="any"
                value={outputPrice}
                onInvalid={reveal}
                onChange={(event) => setOutputPrice(event.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${formId}-window`}>Window size</label>
            <input
              id={`${formId}-window`}
              className="input"
              type="number"
              min={1}
              step={1}
              value={windowSize}
              placeholder="8192"
              aria-describedby={`${formId}-window-hint`}
              onInvalid={reveal}
              onChange={(event) => setWindowSize(event.target.value)}
            />
            <span className="muted sm" id={`${formId}-window-hint`}>
              Context window in tokens. Leave empty to use 8,192 when the model is unknown.
            </span>
          </div>
          {!typingModel && !listFailed && typeModelButton}
        </div>
      </details>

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
