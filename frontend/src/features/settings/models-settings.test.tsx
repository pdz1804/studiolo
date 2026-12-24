import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Handler, renderWithProviders, stubApi } from "../../test/api-stub";
import { ModelsSettings } from "./models-settings";
import { SettingsPage } from "./settings-page";

afterEach(() => vi.unstubAllGlobals());

const unset = (name: string) => ({
  name,
  provider: null,
  model: "",
  base_url: null,
  temperature: null,
  max_tokens: null,
  thinking: null,
  can_read_images: false,
  can_read_images_set: null,
  source: "none",
  key_set: false,
  needs_key: true,
  usable: false,
});
const fast = {
  ...unset("fast"),
  provider: "openai",
  model: "gpt-4.1-mini",
  thinking: "low",
  source: "database",
  key_set: true,
  usable: true,
};
const deep = {
  ...unset("deep"),
  provider: "anthropic",
  model: "claude-test",
  thinking: "medium",
  source: "database",
};
const keys = (saved: ReadonlyArray<string>) => ({
  anthropic: saved.includes("anthropic"),
  openai: saved.includes("openai"),
  google: saved.includes("google"),
  ollama: false,
  openai_compatible: false,
});
const profiles = { profiles: [fast, deep, unset("offline")], keys: keys(["openai"]) };

const listModels: Handler = (body) => {
  const provider = (body as { provider: string }).provider;
  return {
    models:
      provider === "openai"
        ? [
            { id: "gpt-4.1-mini", label: "gpt-4.1-mini" },
            { id: "gpt-5", label: "gpt-5" },
          ]
        : [{ id: "claude-test", label: "claude-test" }],
    key_set: provider === "openai",
    message: null,
    key_rejected: false,
  };
};

function start(routes: Record<string, Handler> = {}) {
  const calls = stubApi({
    "profiles.list": () => profiles,
    "profiles.models.list": listModels,
    "settings.chat.get": () => ({ show_thinking: true }),
    "settings.chat.set": (body) => body,
    "profiles.save": (body) => ({ ...fast, ...(body as object), source: "database" }),
    ...routes,
  });
  renderWithProviders(<ModelsSettings />);
  return calls;
}

describe("ModelsSettings", () => {
  it("renders providers, who does what, and the show-thinking toggle", async () => {
    start();
    expect(await screen.findByRole("heading", { name: "Models" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Providers" })).toBeInTheDocument();
    expect(await screen.findByText("OpenAI")).toBeInTheDocument();
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change key" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add key" })).toHaveLength(2);
    expect(screen.getByText("Ollama")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Who does what" })).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "gpt-5" })).toBeInTheDocument();
    const fastThinking = screen.getByRole("group", { name: "Thinking for Fast" });
    expect(within(fastThinking).getByRole("button", { name: "Low" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const deepThinking = screen.getByRole("group", { name: "Thinking for Deep" });
    expect(within(deepThinking).getByRole("button", { name: "Medium" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const toggle = await screen.findByRole("checkbox", { name: /Show its thinking in chat/ });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toBeChecked();
  });

  it("does not show installation facts", async () => {
    stubApi({
      "profiles.list": () => profiles,
      "profiles.models.list": listModels,
      "settings.chat.get": () => ({ show_thinking: true }),
    });
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByRole("heading", { name: "Who does what" })).toBeInTheDocument();
    expect(screen.queryByText("Vault folder")).toBeNull();
    expect(screen.queryByText("App version")).toBeNull();
    expect(screen.queryByText("Version")).toBeNull();
    expect(screen.queryByText("Search")).toBeNull();
    expect(screen.queryByText("Actions")).toBeNull();
    expect(screen.queryByText("Keyword and meaning")).toBeNull();
  });

  it("saves the show-thinking toggle through the settings client", async () => {
    const calls = start();
    const toggle = await screen.findByRole("checkbox", { name: /Show its thinking in chat/ });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.find((c) => c.action === "settings.chat.set")?.body).toEqual({
        show_thinking: false,
      }),
    );
    expect(toggle).not.toBeChecked();
  });

  it("saves the thinking level of a profile through the generated client", async () => {
    const calls = start();
    const fastThinking = await screen.findByRole("group", { name: "Thinking for Fast" });
    const high = within(fastThinking).getByRole("button", { name: "High" });
    await waitFor(() => expect(high).toBeEnabled());
    fireEvent.click(high);
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      name: "fast",
      provider: "openai",
      model: "gpt-4.1-mini",
      base_url: null,
      temperature: null,
      max_tokens: null,
      can_read_images: null,
      thinking: "high",
    });
  });

  it("saves a provider key from the providers list", async () => {
    const calls = start({
      "profiles.key.set": (body) => ({
        provider: (body as { provider: string }).provider,
        key_set: true,
      }),
    });
    await screen.findByText("Connected");
    const add = screen.getAllByRole("button", { name: "Add key" });
    const first = add[0];
    if (!first) throw new Error("missing Add key button");
    fireEvent.click(first);
    fireEvent.change(screen.getByLabelText("Anthropic API key"), {
      target: { value: "sk-ant-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "profiles.key.set")?.body).toEqual({
        provider: "anthropic",
        key: "sk-ant-test",
      }),
    );
  });

  it("remembers a saved provider key after Settings is reopened", async () => {
    const saved = new Set<string>();
    const listed = () => ({
      profiles: [unset("fast"), unset("deep"), unset("offline")],
      keys: keys([...saved]),
    });
    stubApi({
      "profiles.list": listed,
      "profiles.models.list": listModels,
      "settings.chat.get": () => ({ show_thinking: true }),
      "settings.chat.set": (body) => body,
      "profiles.key.set": (body) => {
        const provider = (body as { provider: string }).provider;
        saved.add(provider);
        return { provider, key_set: true };
      },
    });
    const first = renderWithProviders(<ModelsSettings />);
    const openAiRow = (await screen.findByText("OpenAI")).closest("li");
    if (!openAiRow) throw new Error("missing OpenAI row");
    fireEvent.click(within(openAiRow).getByRole("button", { name: "Add key" }));
    fireEvent.change(screen.getByLabelText("OpenAI API key"), {
      target: { value: "sk-openai-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await within(openAiRow).findByText("Connected")).toBeInTheDocument();
    first.unmount();

    renderWithProviders(<ModelsSettings />);
    const reopened = (await screen.findByText("OpenAI")).closest("li");
    if (!reopened) throw new Error("missing OpenAI row");
    expect(await within(reopened).findByText("Connected")).toBeInTheDocument();
    expect(within(reopened).getByRole("button", { name: "Change key" })).toBeInTheDocument();
  });

  it("shows the reason when the provider's model list cannot be loaded", async () => {
    start({
      "profiles.models.list": (body) => {
        if ((body as { provider: string }).provider === "openai") {
          return {
            models: [],
            key_set: true,
            message: "The provider rejected the key.",
            key_rejected: true,
          };
        }
        return listModels(body);
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("The provider rejected the key.");
  });

  it("refreshes the model list after a provider key is saved", async () => {
    let anthropicKey = false;
    const listed = () => ({
      profiles: [fast, { ...deep, key_set: anthropicKey, usable: anthropicKey }, unset("offline")],
      keys: keys(["openai", ...(anthropicKey ? ["anthropic"] : [])]),
    });
    const calls = stubApi({
      "profiles.list": listed,
      "profiles.models.list": (body) => {
        const provider = (body as { provider: string }).provider;
        if (provider !== "anthropic") return listModels(body);
        return anthropicKey
          ? {
              models: [
                { id: "claude-test", label: "claude-test" },
                { id: "claude-new", label: "claude-new" },
              ],
              key_set: true,
              message: null,
              key_rejected: false,
            }
          : { models: [], key_set: false, message: null, key_rejected: false };
      },
      "profiles.key.set": (body) => {
        anthropicKey = true;
        return { provider: (body as { provider: string }).provider, key_set: true };
      },
      "settings.chat.get": () => ({ show_thinking: true }),
      "settings.chat.set": (body) => body,
    });
    renderWithProviders(<ModelsSettings />);
    const anthropicRow = (await screen.findByText("Anthropic")).closest("li");
    if (!anthropicRow) throw new Error("missing Anthropic row");
    await waitFor(() =>
      expect(calls.filter((c) => c.action === "profiles.models.list")).toHaveLength(2),
    );
    expect(screen.queryByRole("option", { name: "claude-new" })).toBeNull();
    fireEvent.click(within(anthropicRow).getByRole("button", { name: "Add key" }));
    fireEvent.change(screen.getByLabelText("Anthropic API key"), {
      target: { value: "sk-ant-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByRole("option", { name: "claude-new" })).toBeInTheDocument();
  });

  it("refreshes the model list after a provider key is added before the profile reports it", async () => {
    let anthropicKey = false;
    const calls = stubApi({
      "profiles.list": () => ({
        profiles: [fast, deep, unset("offline")],
        keys: keys(["openai", ...(anthropicKey ? ["anthropic"] : [])]),
      }),
      "profiles.models.list": (body) => {
        const provider = (body as { provider: string }).provider;
        if (provider !== "anthropic") return listModels(body);
        return anthropicKey
          ? {
              models: [
                { id: "claude-test", label: "claude-test" },
                { id: "claude-new", label: "claude-new" },
              ],
              key_set: true,
              message: null,
              key_rejected: false,
            }
          : { models: [], key_set: false, message: null, key_rejected: false };
      },
      "profiles.key.set": (body) => {
        anthropicKey = true;
        return { provider: (body as { provider: string }).provider, key_set: true };
      },
      "settings.chat.get": () => ({ show_thinking: true }),
      "settings.chat.set": (body) => body,
    });
    renderWithProviders(<ModelsSettings />);
    const anthropicRow = (await screen.findByText("Anthropic")).closest("li");
    if (!anthropicRow) throw new Error("missing Anthropic row");
    await waitFor(() =>
      expect(calls.filter((c) => c.action === "profiles.models.list")).toHaveLength(2),
    );
    expect(screen.queryByRole("option", { name: "claude-new" })).toBeNull();
    fireEvent.click(within(anthropicRow).getByRole("button", { name: "Add key" }));
    fireEvent.change(screen.getByLabelText("Anthropic API key"), {
      target: { value: "sk-ant-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByRole("option", { name: "claude-new" })).toBeInTheDocument();
  });

  it("refreshes the model list after a provider key is replaced", async () => {
    let anthropicReplaced = false;
    stubApi({
      "profiles.list": () => ({
        profiles: [fast, { ...deep, key_set: true, usable: true }, unset("offline")],
        keys: keys(["openai", "anthropic"]),
      }),
      "profiles.models.list": (body) => {
        const provider = (body as { provider: string }).provider;
        if (provider !== "anthropic") return listModels(body);
        return anthropicReplaced
          ? {
              models: [
                { id: "claude-test", label: "claude-test" },
                { id: "claude-new", label: "claude-new" },
              ],
              key_set: true,
              message: null,
              key_rejected: false,
            }
          : {
              models: [],
              key_set: true,
              message: "The provider rejected the key.",
              key_rejected: true,
            };
      },
      "profiles.key.set": (body) => {
        anthropicReplaced = true;
        return { provider: (body as { provider: string }).provider, key_set: true };
      },
      "settings.chat.get": () => ({ show_thinking: true }),
      "settings.chat.set": (body) => body,
    });
    renderWithProviders(<ModelsSettings />);
    const anthropicRow = (await screen.findByText("Anthropic")).closest("li");
    if (!anthropicRow) throw new Error("missing Anthropic row");
    expect(await screen.findByRole("alert")).toHaveTextContent("The provider rejected the key.");
    fireEvent.click(within(anthropicRow).getByRole("button", { name: "Change key" }));
    fireEvent.change(screen.getByLabelText("Anthropic API key"), {
      target: { value: "sk-ant-replaced" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByRole("option", { name: "claude-new" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
