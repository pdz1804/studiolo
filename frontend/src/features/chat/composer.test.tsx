import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRecord, SkillRecord } from "../../api/actions";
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

const skill = (id: string, tier: "yours" | "system"): SkillRecord =>
  ({
    id,
    tier,
    error: null,
    body: "x",
    skill_md: "",
    resources: [],
    used_by: [],
    unavailable_actions: [],
    manifest: { name: id, description: `${id} skill`, allowed_actions: [] },
  }) as SkillRecord;

const skills = [skill("weekly-digest", "system"), skill("mine-skill", "yours")];

async function setup() {
  stubApi({});
  const onSend = vi.fn();
  const onAgentChange = vi.fn();
  renderWithProviders(
    <Composer
      agents={agents}
      skills={skills}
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

  it("opens the skill picker on /, picks one as a chip and sends it with the message", async () => {
    const { box, onSend, onAgentChange } = await setup();
    type(box, "/");
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("/mine-skill");
    expect(options[1]).toHaveTextContent("/weekly-digest");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onAgentChange).not.toHaveBeenCalled(); // a skill never changes who answers
    expect(screen.getByText("/weekly-digest", { selector: ".tok" })).toBeInTheDocument();
    type(box, "summarise this week");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("summarise this week", "weekly-digest");
    expect(screen.queryByText("/weekly-digest", { selector: ".tok" })).toBeNull(); // one message only
  });

  it("lets a skill be sent alone and removed before sending", async () => {
    const { box, onSend } = await setup();
    type(box, "/weekly");
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("Use the weekly-digest skill.", "weekly-digest");
    type(box, "/mine");
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Stop using /mine-skill" }));
    type(box, "hello");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenLastCalledWith("hello", undefined);
  });

  it("offers /new-skill and says so when no skill matches", async () => {
    const { box } = await setup();
    type(box, "/new");
    expect(await screen.findByRole("option", { name: /new-skill/ })).toBeInTheDocument();
    type(box, "/zzz");
    expect(await screen.findByText(/No skill matches/)).toBeInTheDocument();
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
    expect(onSend).toHaveBeenCalledWith("Xin chào", undefined);
    expect(box).toHaveValue("");
  });

  it("does not send an empty message", async () => {
    const { box, onSend } = await setup();
    type(box, "   ");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("offers Stop only while an answer is being written, and Send otherwise", async () => {
    stubApi({});
    const onStop = vi.fn();
    const props = {
      agents,
      skills,
      agentId: "librarian",
      onAgentChange: () => undefined,
      onSend: () => undefined,
      onStop,
    };
    const view = renderWithProviders(<Composer {...props} busy={false} />);
    await screen.findByRole("combobox", { name: "Message" });
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();

    view.unmount();
    renderWithProviders(<Composer {...props} busy />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    // The box stays usable, so the owner can write the next question while it winds down.
    expect(screen.getByRole("combobox", { name: "Message" })).not.toBeDisabled();
  });
});
