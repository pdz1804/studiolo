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
  it("lists weekly digests under the profile the Digest Clerk runs on", async () => {
    start();
    expect(
      await screen.findByText("Everyday chat, drafts from links and weekly digests."),
    ).toBeInTheDocument();
    expect(screen.getByText("Harder questions.")).toBeInTheDocument();
  });

  it("lists the three defaults and says a key is set without showing it", async () => {
    start();
    expect(await screen.findByText("OpenAI · gpt-4.1-mini")).toBeInTheDocument();
    expect(screen.getByText("key set ✓")).toBeInTheDocument();
    expect(screen.getAllByText("Not set up")).toHaveLength(2);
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
    const form = screen.getByRole("form");
    expect(await within(form).findByRole("option", { name: "gpt-new" })).toBeInTheDocument();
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
    const form = screen.getByRole("form");
    expect(await within(form).findByText("Could not reach the provider.")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Type a model id instead" }));
    fireEvent.change(within(form).getByLabelText("Model id"), { target: { value: "gpt-typed" } });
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
    const form = screen.getByRole("form");
    expect(await within(form).findByRole("option", { name: "gpt-new" })).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).toHaveValue("gpt-retired");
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

describe("thinking in the profile form", () => {
  it("opens the extra options, marks the form dirty, and saves a changed level", async () => {
    const calls = start({
      "profiles.list": () => ({ profiles: [{ ...fast, thinking: "low" }] }),
    });
    await openForm("Edit");
    expect(screen.getByText("More options").closest("details")).toHaveAttribute("open");
    const select = screen.getByLabelText("Thinking");
    expect(select).toHaveValue("low");
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    fireEvent.change(select, { target: { value: "max" } });
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    expect(calls.find((c) => c.action === "profiles.save")?.body).toMatchObject({
      thinking: "max",
    });
  });

  it("shows the provider default when a profile has no thinking level", async () => {
    start({ "profiles.list": () => ({ profiles: [{ ...fast, thinking: null }] }) });
    await openForm("Edit");
    expect(screen.getByText("More options").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Thinking")).toHaveDisplayValue("Provider default");
  });
});

describe("own price and window size", () => {
  const priced = {
    ...fast,
    input_price_per_mtok: 1.5,
    cached_input_price_per_mtok: 0.25,
    output_price_per_mtok: 4,
    window_size: 32768,
  };
  const saved = async (calls: ReturnType<typeof start>) => {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.save")).toBe(true));
    return calls.find((c) => c.action === "profiles.save")?.body;
  };

  it("shows saved prices and window size and sends edits as numbers", async () => {
    const calls = start({ "profiles.list": () => ({ profiles: [priced] }) });
    await openForm("Edit");
    expect(screen.getByLabelText("Input price")).toHaveDisplayValue("1.5");
    expect(screen.getByLabelText("Cached price")).toHaveDisplayValue("0.25");
    expect(screen.getByLabelText("Output price")).toHaveDisplayValue("4");
    expect(screen.getByLabelText("Window size")).toHaveDisplayValue("32768");
    expect(screen.getByLabelText("Input price").closest("details")).toHaveAttribute("open");

    fireEvent.change(screen.getByLabelText("Input price"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Cached price"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Output price"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Window size"), { target: { value: "65536" } });
    expect(await saved(calls)).toMatchObject({
      input_price_per_mtok: 2,
      cached_input_price_per_mtok: null,
      output_price_per_mtok: 6,
      window_size: 65536,
    });
  });

  it("accepts prices with more than two decimals", async () => {
    const calls = start({ "profiles.list": () => ({ profiles: [priced] }) });
    await openForm("Edit");
    const input = screen.getByLabelText("Input price") as HTMLInputElement;
    const cached = screen.getByLabelText("Cached price") as HTMLInputElement;
    const output = screen.getByLabelText("Output price") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0.075" } });
    fireEvent.change(cached, { target: { value: "0.027" } });
    fireEvent.change(output, { target: { value: "0.3" } });
    for (const field of [input, cached, output]) {
      expect(field.validity.stepMismatch).toBe(false);
      expect(field.validity.valid).toBe(true);
    }
    expect(await saved(calls)).toMatchObject({
      input_price_per_mtok: 0.075,
      cached_input_price_per_mtok: 0.027,
      output_price_per_mtok: 0.3,
    });
  });

  it("sends null when prices and window size are left empty", async () => {
    const calls = start();
    await openForm("Edit");
    expect(screen.getByLabelText("Input price").closest("details")).not.toHaveAttribute("open");
    expect(await saved(calls)).toMatchObject({
      input_price_per_mtok: null,
      cached_input_price_per_mtok: null,
      output_price_per_mtok: null,
      window_size: null,
    });
  });
});

describe("a model that cannot turn thinking off", () => {
  const stuck = (thinking: string | null) => ({
    ...fast,
    provider: "google",
    model: "gemini-3-flash-preview",
    thinking,
    can_turn_thinking_off: false,
  });
  const panel = (thinking: string | null) =>
    start({ "profiles.list": () => ({ profiles: [stuck(thinking)] }) });

  it("does not offer Off beside the profile, and says why", async () => {
    const calls = panel("low");
    const off = await screen.findByRole("button", { name: "Off" });
    expect(off).toBeDisabled();
    expect(off).toHaveAccessibleDescription("This model can\u2019t turn thinking off.");
    fireEvent.click(off);
    expect(calls.some((c) => c.action === "profiles.save")).toBe(false);
  });

  it("does not show a saved Off as if thinking were off", async () => {
    panel("off");
    const off = await screen.findByRole("button", { name: "Off" });
    expect(off).toHaveAttribute("aria-pressed", "false");
    expect(off).toHaveAccessibleDescription(
      "Saved as Off, but this model still thinks. Choose a level.",
    );
  });

  it("does not offer Off in the form for the saved model", async () => {
    panel("low");
    await openForm("Edit");
    expect(within(screen.getByLabelText("Thinking")).queryByText("Off")).toBeNull();
  });

  it("names a saved Off in the form as not available", async () => {
    panel("off");
    await openForm("Edit");
    expect(screen.getByLabelText("Thinking")).toHaveDisplayValue("Off (this model still thinks)");
  });

  it("offers Off again in the form once another model is typed or chosen", async () => {
    start({
      "profiles.list": () => ({
        profiles: [{ ...fast, can_turn_thinking_off: false }],
      }),
    });
    await openForm("Edit");
    await screen.findByRole("option", { name: "gpt-new" });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gpt-new" } });
    expect(within(screen.getByLabelText("Thinking")).getByText("Off")).toBeInTheDocument();
  });
});
