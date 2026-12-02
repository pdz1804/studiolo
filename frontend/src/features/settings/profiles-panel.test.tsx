import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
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

describe("ProfilesPanel", () => {
  it("lists the three defaults and says a key is set without showing it", async () => {
    stubApi({ "profiles.list": () => profiles });
    renderWithProviders(<ProfilesPanel />);
    expect(await screen.findByText("OpenAI · gpt-4.1-mini")).toBeInTheDocument();
    expect(screen.getByText("key set ✓")).toBeInTheDocument();
    expect(screen.getAllByText(/Not set up/)).toHaveLength(2);
  });

  it("reports a successful connection test", async () => {
    stubApi({
      "profiles.list": () => profiles,
      "profiles.test": () => ({ ok: true, message: "The model answered.", latency_ms: 412 }),
    });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Test connection for fast" }));
    expect(await screen.findByText(/Works: the model answered in 412 ms/)).toBeInTheDocument();
  });

  it("shows a failed test in plain words", async () => {
    stubApi({
      "profiles.list": () => profiles,
      "profiles.test": () => ({
        ok: false,
        message: "The provider rejected the key. Check that it is correct and still active.",
      }),
    });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Test connection for fast" }));
    expect(await screen.findByText(/provider rejected the key/)).toBeInTheDocument();
  });

  it("saves a profile, sends the key only to the keychain action, and forgets it", async () => {
    const calls = stubApi({
      "profiles.list": () => profiles,
      "profiles.save": (body) => ({ ...unset("deep"), ...(body as object), source: "database" }),
      "profiles.key.set": () => ({ provider: "anthropic", key_set: true }),
    });
    renderWithProviders(<ProfilesPanel />);
    const deep = (await screen.findAllByRole("button", { name: "Set up" }))[0];
    if (!deep) throw new Error("no Set up button");
    fireEvent.click(deep);
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "anthropic" } });
    fireEvent.change(screen.getByLabelText("Model id"), { target: { value: "claude-test" } });
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: "sk-secret-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((c) => c.action === "profiles.key.set")).toBe(true));
    const save = calls.find((c) => c.action === "profiles.save");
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

  it("explains a refused save", async () => {
    stubApi({
      "profiles.list": () => profiles,
      "profiles.save": () => problem(422, "invalid_input", "the base URL must start with http://"),
    });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the base URL must start with http://",
    );
  });

  it("asks nothing about a key for a local Ollama profile", async () => {
    stubApi({ "profiles.list": () => profiles });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "ollama" } });
    expect(screen.getByText(/No key needed/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
  });
  it("offers to remove the key of the provider chosen now, not the one saved", async () => {
    stubApi({ "profiles.list": () => profiles });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Remove the OpenAI key" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "anthropic" } });
    expect(screen.queryByRole("button", { name: /^Remove the .* key$/ })).toBeNull();
    expect(screen.getByPlaceholderText("Paste your key")).toBeInTheDocument();
  });

  it("warns that the key goes to the base URL typed", async () => {
    stubApi({ "profiles.list": () => profiles });
    renderWithProviders(<ProfilesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    expect(screen.queryByText(/sent to this address/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Base URL/), {
      target: { value: "https://proxy.example/v1" },
    });
    expect(screen.getByText(/Your key is sent to this address/)).toBeInTheDocument();
  });
});
