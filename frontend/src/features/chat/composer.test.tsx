import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRecord } from "../../api/actions";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { Composer } from "./composer";

afterEach(() => vi.unstubAllGlobals());

const make = (id: string, tier: "yours" | "system"): AgentRecord =>
  ({
    id,
    tier,
    enabled: true,
    error: null,
    unavailable_actions: [],
    yaml_text: "",
    spec: {
      id,
      name: id[0]?.toUpperCase() + id.slice(1),
      description: `${id} helps`,
      profile: "fast",
      instructions: "x",
      allowed_actions: [],
      skills: [],
      chat: true,
    },
  }) as AgentRecord;

const agents = [make("librarian", "system"), make("mine", "yours")];

async function setup() {
  stubApi({});
  const onSend = vi.fn();
  const onAgentChange = vi.fn();
  renderWithProviders(
    <Composer
      agents={agents}
      agentId="librarian"
      onAgentChange={onAgentChange}
      onSend={onSend}
      onStop={() => undefined}
      busy={false}
    />,
  );
  const box = await screen.findByRole("combobox", { name: "Message" });
  return { box, onSend, onAgentChange };
}

function type(box: HTMLElement, value: string) {
  fireEvent.change(box, { target: { value, selectionStart: value.length } });
}

describe("Composer", () => {
  it("opens the agent picker on @, Yours first, and picks with the keyboard", async () => {
    const { box, onAgentChange } = await setup();
    type(box, "@");
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("@Mine");
    expect(options[1]).toHaveTextContent("@Librarian");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onAgentChange).toHaveBeenCalledWith("librarian");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("filters while typing and closes on Escape", async () => {
    const { box } = await setup();
    type(box, "@lib");
    expect(await screen.findAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("shows an honest empty state for skills on /", async () => {
    const { box } = await setup();
    type(box, "/");
    expect(await screen.findByText(/No skills yet/)).toBeInTheDocument();
  });

  it("does not open a picker for a URL", async () => {
    const { box } = await setup();
    type(box, "read https://example.com/a");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText("Choose a skill")).toBeNull();
  });

  it("sends on Enter, keeps Shift+Enter for a new line, and ignores Enter while composing", async () => {
    const { box, onSend } = await setup();
    type(box, "Xin chào");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("Xin chào");
    expect(box).toHaveValue("");
  });

  it("does not send an empty message", async () => {
    const { box, onSend } = await setup();
    type(box, "   ");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });
});
