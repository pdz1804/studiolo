import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Handler, problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { ProfilesPanel } from "./profiles-panel";

afterEach(() => vi.unstubAllGlobals());

const unset = (name: string) => ({
  name,
  provider: null,
  model: "",
  base_url: null,
  temperature: null,
  max_tokens: null,
  source: "none",
  key_set: false,
  needs_key: true,
  usable: false,
});
const fast = {
  ...unset("fast"),
  provider: "openai",
  model: "gpt-4.1-mini",
  source: "database",
  key_set: true,
  usable: true,
};
const profiles = { profiles: [fast, unset("deep"), unset("offline")] };

type Asked = { provider: string; key: string | null; base_url: string | null };
const MODELS = {
  openai: [
    { id: "gpt-new", label: "gpt-new" },
    { id: "gpt-4.1-mini", label: "gpt-4.1-mini" },
  ],
  anthropic: [{ id: "claude-test", label: "Claude Test" }],
} as Record<string, Array<{ id: string; label: string }>>;

/** Like the real server: OpenAI has a saved key, every other provider needs one typed. */
const listModels: Handler = (body) => {
  const { provider, key } = body as Asked;
  const saved = provider === "openai";
  const open = saved || key != null || provider === "ollama";
  return {
    models: open ? (MODELS[provider] ?? []) : [],
    key_set: saved,
    message: null,
    key_rejected: false,
  };
};

function start(routes: Record<string, Handler> = {}) {
  const calls = stubApi({
    "profiles.list": () => profiles,
    "profiles.models.list": listModels,
    "profiles.save": (body) => ({ ...unset("x"), ...(body as object), source: "database" }),
    ...routes,
  });
  renderWithProviders(<ProfilesPanel />);
  return calls;
}

async function openForm(button: "Set up" | "Edit" | "Add profile") {
  const found = (await screen.findAllByRole("button", { name: button }))[0];
  if (!found) throw new Error(`no ${button} button`);
  fireEvent.click(found);
}

function choose(provider: string) {
  fireEvent.change(screen.getByLabelText("Provider"), { target: { value: provider } });
}

/** A real paste: the paste event first, then the field's new value. */
function paste(text: string) {
  const field = screen.getByLabelText(/^API key/);
  fireEvent.paste(field, { clipboardData: { getData: () => text } });
  fireEvent.change(field, { target: { value: text } });
}

describe("ProfilesPanel", () => {
  it("lists the three defaults and says a key is set without showing it", async () => {
    start();
    expect(await screen.findByText("OpenAI · gpt-4.1-mini")).toBeInTheDocument();
    expect(screen.getByText("key set ✓")).toBeInTheDocument();
    expect(screen.getAllByText(/Not set up/)).toHaveLength(2);
  });

  it("reports a successful connection test", async () => {
    start({
      "profiles.test": () => ({ ok: true, message: "The model answered.", latency_ms: 412 }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Test connection for fast" }));
    expect(await screen.findByText(/Works: the model answered in 412 ms/)).toBeInTheDocument();
  });

  it("shows a failed test in plain words", async () => {
    start({
      "profiles.test": () => ({
        ok: false,
        message: "The provider rejected the key. Check that it is correct and still active.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Test connection for fast" }));
    expect(await screen.findByText(/provider rejected the key/)).toBeInTheDocument();
  });
});

describe("providers", () => {
  it("shows which providers are connected and saves a key from their row", async () => {
    const calls = start({
      "profiles.key.set": () => ({ provider: "anthropic", key_set: true }),
    });
    const openai = (await screen.findByText("OpenAI", { selector: ".provider-name" })).closest(
      "li",
    );
    if (!openai) throw new Error("no OpenAI provider row");
    expect(await within(openai).findByText("Connected")).toBeInTheDocument();
    expect(within(openai).getByRole("button", { name: "Change key" })).toBeInTheDocument();

    const anthropic = screen.getByText("Anthropic", { selector: ".provider-name" }).closest("li");
    if (!anthropic) throw new Error("no Anthropic provider row");
    expect(within(anthropic).queryByText("Connected")).toBeNull();
    fireEvent.click(within(anthropic).getByRole("button", { name: "Add key" }));
    fireEvent.change(within(anthropic).getByLabelText("Anthropic API key"), {
      target: { value: "sk-ant-123" },
    });
    fireEvent.click(within(anthropic).getByRole("button", { name: "Save key" }));

    await waitFor(() =>
      expect(calls.find((c) => c.action === "profiles.key.set")?.body).toEqual({
        provider: "anthropic",
        key: "sk-ant-123",
      }),
    );
    expect(await screen.findByText("Saved the Anthropic key")).toBeInTheDocument();
    expect(within(anthropic).getByText("Connected")).toBeInTheDocument();
  });
});

describe("which model does what", () => {
  const own = { ...fast, thinking: null, can_turn_thinking_off: true };

  it("shows each purpose's thinking level and saves a new one", async () => {
    let saved: typeof own = own;
    const calls = start({
      "profiles.list": () => ({
        profiles: [saved, unset("deep"), unset("offline")],
      }),
      "profiles.save": (body) => {
        saved = { ...own, ...(body as object), source: "database" };
        return saved;
      },
    });
    const fastGroup = await screen.findByRole("group", { name: "Thinking for Fast" });
    await waitFor(() =>
      expect(within(fastGroup).getByRole("button", { name: "Off" })).toBeEnabled(),
    );
    expect(within(fastGroup).getByRole("button", { name: "Low" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const deepGroup = screen.getByRole("group", { name: "Thinking for Deep" });
    expect(within(deepGroup).getByRole("button", { name: "Medium" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(fastGroup).getByRole("button", { name: "High" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      name: "fast",
      provider: "openai",
      model: "gpt-4.1-mini",
      thinking: "high",
    });
    await waitFor(() =>
      expect(within(fastGroup).getByRole("button", { name: "High" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("changes the model of a purpose from the provider's list", async () => {
    const calls = start();
    const select = await screen.findByRole("combobox", { name: /Fast/ });
    await waitFor(() =>
      expect(within(select).getByRole("option", { name: "gpt-new" })).toBeInTheDocument(),
    );
    fireEvent.change(select, { target: { value: "gpt-new" } });
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      name: "fast",
      provider: "openai",
      model: "gpt-new",
      thinking: null,
    });
  });

  it("does not offer off for a model that always thinks", async () => {
    start({
      "profiles.list": () => ({
        profiles: [
          {
            ...own,
            provider: "anthropic",
            model: "claude-test",
            thinking: "low",
            can_turn_thinking_off: false,
          },
          unset("deep"),
          unset("offline"),
        ],
      }),
    });
    const group = await screen.findByRole("group", { name: "Thinking for Fast" });
    await waitFor(() => expect(within(group).getByRole("button", { name: "Low" })).toBeEnabled());
    expect(within(group).getByRole("button", { name: "Off" })).toBeDisabled();
    expect(within(group).getByRole("button", { name: "Low" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

describe("show thinking in chat", () => {
  it("saves the choice through the app setting", async () => {
    let show = true;
    const calls = start({
      "settings.chat.get": () => ({ show_thinking: show }),
      "settings.chat.set": (body) => {
        show = (body as { show_thinking: boolean }).show_thinking;
        return { show_thinking: show };
      },
    });
    const box = await screen.findByRole("checkbox", { name: /Show its thinking in chat/ });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() =>
      expect(calls.find((c) => c.action === "settings.chat.set")?.body).toEqual({
        show_thinking: false,
      }),
    );
    expect(await screen.findByText("Thinking is hidden in chat")).toBeInTheDocument();
    await waitFor(() => expect(box).not.toBeChecked());
  });

  it("starts unchecked when thinking is already hidden", async () => {
    start({ "settings.chat.get": () => ({ show_thinking: false }) });
    const box = await screen.findByRole("checkbox", { name: /Show its thinking in chat/ });
    await waitFor(() => expect(box).not.toBeChecked());
    expect(box).toBeEnabled();
  });
});

describe("setting up a profile", () => {
  it("goes provider, pasted key, model from the list, and sends the key to the keychain", async () => {
    const calls = start({
      "profiles.key.set": () => ({ provider: "anthropic", key_set: true }),
    });
    await openForm("Set up");
    choose("anthropic");
    expect(await screen.findByRole("option", { name: "Paste your key first" })).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).toBeDisabled();

    paste("sk-secret-123");
    expect(await screen.findByRole("option", { name: "Claude Test" })).toBeInTheDocument();
    // Loading the list does not store the key; saving does.
    expect(calls.some((c) => c.action === "profiles.key.set")).toBe(false);
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "claude-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => expect(calls.some((c) => c.action === "profiles.key.set")).toBe(true));
    const save = calls.find((c) => c.action === "profiles.save");
    expect(save?.body).toMatchObject({ name: "deep", provider: "anthropic", model: "claude-test" });
    expect(JSON.stringify(save?.body)).not.toContain("sk-secret-123");
    expect(calls.find((c) => c.action === "profiles.key.set")?.body).toEqual({
      provider: "anthropic",
      key: "sk-secret-123",
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Saved the deep profile and its key",
    );
    expect(screen.queryByDisplayValue("sk-secret-123")).toBeNull();
  });

  it("loads the list by itself when a key is already saved", async () => {
    start();
    await openForm("Set up");
    const model = screen.getByLabelText("Model");
    expect(await within(model).findByRole("option", { name: "gpt-new" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load models" })).toBeNull();
  });

  it("does not send a half-typed key, only when asked", async () => {
    const calls = start();
    await openForm("Set up");
    choose("anthropic");
    const field = screen.getByLabelText(/^API key/);
    fireEvent.change(field, { target: { value: "sk-" } });
    fireEvent.change(field, { target: { value: "sk-typed" } });
    fireEvent.click(await screen.findByRole("button", { name: "Load models" }));
    expect(await screen.findByRole("option", { name: "Claude Test" })).toBeInTheDocument();
    const keys = calls
      .filter((c) => c.action === "profiles.models.list")
      .map((c) => (c.body as Asked).key);
    expect(keys).not.toContain("sk-");
    expect(keys).toContain("sk-typed");
  });

  it("says a key was rejected and refuses to save it over the old one", async () => {
    const calls = start({
      "profiles.models.list": (body) =>
        (body as Asked).key
          ? {
              models: [],
              key_set: true,
              message: "The provider rejected the key.",
              key_rejected: true,
            }
          : listModels(body),
    });
    await openForm("Edit");
    paste("sk-wrong");
    expect(await screen.findByText("The provider rejected the key.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText(/This key was not saved/)).toBeInTheDocument();
    expect(calls.some((c) => c.action === "profiles.save")).toBe(false);
    expect(calls.some((c) => c.action === "profiles.key.set")).toBe(false);
  });

  it("checks a key that was never used to load the list before saving it", async () => {
    const calls = start({
      "profiles.models.list": (body) =>
        (body as Asked).key
          ? { models: [], key_set: true, message: "Rejected.", key_rejected: true }
          : listModels(body),
    });
    await openForm("Edit");
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: "sk-typed-wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText(/This key was not saved/)).toBeInTheDocument();
    expect(calls.some((c) => c.action === "profiles.save")).toBe(false);
    expect(calls.some((c) => c.action === "profiles.key.set")).toBe(false);
  });

  it("lets a model id be typed when the list cannot be loaded", async () => {
    const calls = start({
      "profiles.models.list": () => ({
        models: [],
        key_set: true,
        message: "Could not reach the provider.",
        key_rejected: false,
      }),
    });
    await openForm("Set up");
    expect(await screen.findByText("Could not reach the provider.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Type a model id instead" }));
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "gpt-typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      model: "gpt-typed",
    });
  });

  it("keeps a saved model the provider no longer lists, and the hidden options", async () => {
    const old = { ...fast, model: "gpt-retired", temperature: 0.4, max_tokens: 900 };
    const calls = start({ "profiles.list": () => ({ profiles: [old] }) });
    await openForm("Edit");
    const model = screen.getByLabelText("Model");
    expect(await within(model).findByRole("option", { name: "gpt-new" })).toBeInTheDocument();
    expect(model).toHaveValue("gpt-retired");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      model: "gpt-retired",
      temperature: 0.4,
      max_tokens: 900,
    });
  });

  it("keeps the rarely used fields closed until asked for", async () => {
    start();
    await openForm("Set up");
    expect(screen.getByText("More options").closest("details")).not.toHaveAttribute("open");
  });

  it("explains a refused save", async () => {
    start({
      "profiles.save": () => problem(422, "invalid_input", "the base URL must start with http://"),
    });
    await openForm("Edit");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the base URL must start with http://",
    );
  });

  it("asks nothing about a key for a local Ollama profile", async () => {
    start();
    await openForm("Add profile");
    choose("ollama");
    expect(screen.getByText(/No key needed/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
    expect(await screen.findByText(/Ollama has no models yet/)).toBeInTheDocument();
  });

  it("asks for the address of an OpenAI-compatible server before anything else", async () => {
    const calls = start();
    await openForm("Set up");
    choose("openai_compatible");
    expect(screen.getByRole("option", { name: "Enter your server's address first" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Enter your server's address.")).toBeInTheDocument();
    const asked = calls
      .filter((c) => c.action === "profiles.models.list")
      .map((c) => (c.body as Asked).provider);
    expect(asked).not.toContain("openai_compatible");
  });

  it("forgets a typed key and the chosen model when the provider changes", async () => {
    start();
    await openForm("Edit");
    paste("sk-openai-only");
    choose("anthropic");
    expect(screen.getByLabelText(/^API key/)).toHaveValue("");
    expect(screen.getByLabelText("Model")).toHaveValue("");
  });

  it("offers to remove the key of the provider chosen now, not the one saved", async () => {
    start();
    await openForm("Edit");
    expect(screen.getByRole("button", { name: "Remove the OpenAI key" })).toBeInTheDocument();
    choose("anthropic");
    expect(screen.queryByRole("button", { name: /^Remove the .* key$/ })).toBeNull();
    expect(screen.getByPlaceholderText("Paste your key")).toBeInTheDocument();
  });

  it("warns that the key goes to the base URL typed", async () => {
    start();
    await openForm("Add profile");
    expect(screen.queryByText(/sent to this address/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://proxy.example/v1" },
    });
    expect(screen.getByText(/Your key is sent to this address/)).toBeInTheDocument();
  });
});

describe("can read images", () => {
  const own = {
    ...fast,
    provider: "openai_compatible",
    model: "my-vision",
    base_url: "http://localhost:9/v1",
    can_read_images: true,
    can_read_images_set: true,
  };
  const field = () => screen.getByLabelText("Can read images");
  const saved = async (calls: ReturnType<typeof start>) => {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    return calls.find((c) => c.action === "profiles.save")?.body;
  };

  it("leaves the question to the model until the owner answers, showing the answer now", async () => {
    const calls = start({
      "profiles.list": () => ({
        profiles: [{ ...fast, can_read_images: true, can_read_images_set: null }],
      }),
    });
    await openForm("Edit");
    expect(field()).toHaveDisplayValue("Automatic (yes)");
    expect(await saved(calls)).toMatchObject({ can_read_images: null });
  });

  it("sends the owner's choice", async () => {
    const calls = start();
    await openForm("Edit");
    fireEvent.change(field(), { target: { value: "no" } });
    expect(await saved(calls)).toMatchObject({ can_read_images: false });
  });

  it("drops the choice when the model changes, and brings it back with the old model", async () => {
    start({ "profiles.list": () => ({ profiles: [own] }) });
    await openForm("Edit");
    expect(field()).toHaveValue("yes");
    fireEvent.click(screen.getByRole("button", { name: "Type a model id instead" }));
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "other" } });
    expect(field()).toHaveDisplayValue("Automatic");
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "my-vision" } });
    expect(field()).toHaveValue("yes");
  });

  it("keeps the choice when the model id only gains a space", async () => {
    start({ "profiles.list": () => ({ profiles: [own] }) });
    await openForm("Edit");
    fireEvent.click(screen.getByRole("button", { name: "Type a model id instead" }));
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "my-vision " } });
    expect(field()).toHaveValue("yes");
  });

  it("drops the choice when the provider changes", async () => {
    start({ "profiles.list": () => ({ profiles: [own] }) });
    await openForm("Edit");
    choose("ollama");
    expect(field()).toHaveDisplayValue("Automatic");
  });
});
