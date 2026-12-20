import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Handler, renderWithProviders, stubApi } from "../../test/api-stub";
import { ModelsSettings } from "./models-settings";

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
const profiles = { profiles: [fast, deep, unset("offline")] };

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
  it("renders providers, which model does what, and the show-thinking toggle", async () => {
    start();
    expect(await screen.findByRole("heading", { name: "Models" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Providers" })).toBeInTheDocument();
    expect(await screen.findByText("OpenAI")).toBeInTheDocument();
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change key" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add key" })).toHaveLength(2);
    expect(screen.getByText("Ollama")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Which model does what" })).toBeInTheDocument();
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
});
