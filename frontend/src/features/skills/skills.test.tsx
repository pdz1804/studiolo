import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillRecord } from "../../api/actions";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { SkillsTab } from "./skills-tab";

afterEach(() => vi.unstubAllGlobals());

const skill = (id: string, tier: "yours" | "system", over: Partial<SkillRecord> = {}) =>
  ({
    id,
    tier,
    error: null,
    body: "Do it.",
    skill_md: `---\nname: ${id}\n---\n\nDo it.\n`,
    resources: [],
    used_by: tier === "system" ? ["digest-clerk"] : [],
    unavailable_actions: [],
    manifest: { name: id, description: `${id} description`, allowed_actions: ["search.query"] },
    ...over,
  }) as SkillRecord;

const listing = {
  skills: [skill("mine", "yours"), skill("weekly-digest", "system")],
  trashed: [skill("gone", "yours")],
  grantable: [{ name: "search.query", permission: "read", description: "Search" }],
};

describe("SkillsTab", () => {
  it("lists Yours before System with who uses each, and offers restore for deleted ones", async () => {
    stubApi({ "skills.list": () => listing });
    renderWithProviders(<SkillsTab open={undefined} edit={undefined} go={() => {}} />);
    const rows = await screen.findAllByRole("button", { name: /^\/(mine|weekly-digest)/ });
    expect(rows[0]).toHaveTextContent("/mine");
    expect(rows[1]).toHaveTextContent("used by @digest-clerk");
    expect(screen.getByRole("button", { name: "Restore /gone" })).toBeInTheDocument();
  });

  it("keeps System skills read-only: only Duplicate to edit", async () => {
    const calls = stubApi({
      "skills.list": () => listing,
      "skills.duplicate": () => skill("weekly-digest-copy", "yours"),
    });
    renderWithProviders(<SkillsTab open="weekly-digest" edit={undefined} go={() => {}} />);
    expect(await screen.findByText("System (read-only)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate to edit" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "skills.duplicate")?.body).toEqual({
        id: "weekly-digest",
      }),
    );
  });

  it("deletes one of Yours to Trash with an Undo that restores it", async () => {
    const calls = stubApi({
      "skills.list": () => listing,
      "skills.delete": () => ({ id: "mine" }),
      "skills.restore": () => skill("mine", "yours"),
    });
    renderWithProviders(<SkillsTab open="mine" edit={undefined} go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("status")).toHaveTextContent("/mine moved to Trash");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "skills.restore")?.body).toEqual({ id: "mine" }),
    );
  });

  it("reports a broken skill file instead of hiding it", async () => {
    stubApi({
      "skills.list": () => ({
        ...listing,
        skills: [skill("bad", "yours", { manifest: null, error: "the file must start with ---" })],
      }),
    });
    renderWithProviders(<SkillsTab open="bad" edit={undefined} go={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("must start with ---");
  });

  it("saves a new skill with the chosen grants", async () => {
    const calls = stubApi({
      "skills.list": () => listing,
      "skills.save": () => skill("recap", "yours"),
    });
    const go = vi.fn();
    renderWithProviders(<SkillsTab open={undefined} edit="new" go={go} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Recap" } });
    fireEvent.change(screen.getByLabelText("When to use it"), { target: { value: "Quick recap" } });
    fireEvent.change(screen.getByLabelText(/^Instructions/), { target: { value: "Recap it." } });
    fireEvent.click(await screen.findByLabelText(/search\.query/));
    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith({ skill: "recap", edit: undefined }));
    expect(calls.find((c) => c.action === "skills.save")?.body).toEqual({
      id: null,
      name: "Recap",
      description: "Quick recap",
      body: "Recap it.",
      allowed_actions: ["search.query"],
    });
  });
});
