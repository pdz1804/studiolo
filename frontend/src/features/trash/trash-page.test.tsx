import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { TrashPage } from "./trash-page";

afterEach(() => vi.unstubAllGlobals());

const none = {
  "chat.threads.list": () => ({ threads: [], trashed: [] }),
  "agents.list": () => ({ agents: [], trashed: [], grantable: [] }),
  "skills.list": () => ({ skills: [], trashed: [], grantable: [] }),
  "automations.list": () => ({
    automations: [],
    trashed: [],
    topics: [],
    scheduler_running: true,
  }),
};
const items = [
  { kind: "note", id: "n-1", title: "Old note", deleted_at: "2026-12-02T08:00:00Z" },
  { kind: "collection", id: "c-1", title: "Old shelf", deleted_at: "2026-12-02T08:05:00Z" },
];

describe("TrashPage", () => {
  it("lists every trashed item with its type", async () => {
    stubApi({ ...none, "library.trash.list": () => ({ items }) });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("Old note")).toBeInTheDocument();
    expect(screen.getByText("Old shelf")).toBeInTheDocument();
    expect(screen.getByText("Collection")).toBeInTheDocument();
  });

  it("lists a trashed task and restores or purges it by its own kind", async () => {
    const calls = stubApi({
      "library.trash.list": () => ({
        items: [
          {
            kind: "task",
            id: "t-1",
            title: "T-0117 Pin the model",
            deleted_at: "2026-12-02T09:00:00Z",
          },
        ],
      }),
      "library.trash.restore": () => ({ kind: "task", id: "t-1", title: "T-0117 Pin the model" }),
    });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("T-0117 Pin the model")).toBeInTheDocument();
    expect(screen.getByText("Task")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore T-0117 Pin the model" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.trash.restore")?.body).toEqual({
        kind: "task",
        id: "t-1",
      }),
    );
  });

  it("lists trashed skills and automations and restores each by its own action", async () => {
    const calls = stubApi({
      ...none,
      "library.trash.list": () => ({ items: [] }),
      "skills.list": () => ({
        skills: [],
        grantable: [],
        trashed: [{ id: "my-flow", tier: "yours", manifest: null, error: null }],
      }),
      "automations.list": () => ({
        automations: [],
        topics: [],
        scheduler_running: true,
        trashed: [{ id: "a-1", name: "Sunday digest", deleted_at: "2026-12-02T10:00:00Z" }],
      }),
      "skills.restore": () => ({ id: "my-flow" }),
      "automations.restore": () => ({ id: "a-1", name: "Sunday digest" }),
    });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("/my-flow")).toBeInTheDocument();
    expect(screen.getByText("Skill")).toBeInTheDocument();
    expect(screen.getByText("Automation")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /forever/ })).toBeNull(); // no purge for these
    fireEvent.click(screen.getByRole("button", { name: "Restore /my-flow" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore Sunday digest" }));
    await waitFor(() => {
      expect(calls.find((c) => c.action === "skills.restore")?.body).toEqual({ id: "my-flow" });
      expect(calls.find((c) => c.action === "automations.restore")?.body).toEqual({ id: "a-1" });
    });
  });

  it("teaches what goes here when Trash is empty", async () => {
    stubApi({ ...none, "library.trash.list": () => ({ items: [] }) });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("Trash is empty.")).toBeInTheDocument();
  });

  it("restores an item", async () => {
    const calls = stubApi({
      ...none,
      "library.trash.list": () => ({ items }),
      "library.trash.restore": () => ({ kind: "note", id: "n-1", title: "Old note" }),
    });
    renderWithProviders(<TrashPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore Old note" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.trash.restore")?.body).toEqual({
        kind: "note",
        id: "n-1",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent('Restored "Old note"');
  });

  it("asks before deleting forever, and Keep it backs out", async () => {
    const calls = stubApi({
      ...none,
      "library.trash.list": () => ({ items }),
      "library.trash.purge": () => ({ kind: "note", id: "n-1" }),
    });
    renderWithProviders(<TrashPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Old note forever" }));
    expect(screen.getByText(/cannot be undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(calls.some((c) => c.action === "library.trash.purge")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Delete Old note forever" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.trash.purge")?.body).toEqual({
        kind: "note",
        id: "n-1",
      }),
    );
  });

  it("lists trashed chats and agents and restores them through their own actions", async () => {
    const calls = stubApi({
      "library.trash.list": () => ({ items: [] }),
      "chat.threads.list": () => ({
        threads: [],
        trashed: [
          {
            id: "t-1",
            title: "Old chat",
            agent_id: "librarian",
            tainted: false,
            created: "2026-12-02T08:00:00Z",
            updated: "2026-12-02T08:00:00Z",
            deleted_at: "2026-12-02T09:00:00Z",
          },
        ],
      }),
      "agents.list": () => ({
        agents: [],
        trashed: [{ id: "study-buddy", tier: "yours", spec: { name: "Study buddy" } }],
        grantable: [],
      }),
      "chat.threads.restore": () => ({ id: "t-1" }),
      "agents.restore": () => ({ id: "study-buddy" }),
    });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("Old chat")).toBeInTheDocument();
    expect(screen.getByText("Study buddy")).toBeInTheDocument();
    expect(screen.getByText("Chat")).toBeInTheDocument();
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Study buddy forever" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore Old chat" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "chat.threads.restore")?.body).toEqual({ id: "t-1" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Restore Study buddy" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "agents.restore")?.body).toEqual({
        id: "study-buddy",
      }),
    );
  });

  it("deletes a chat forever only after a confirm that says its files go too", async () => {
    const calls = stubApi({
      ...none,
      "library.trash.list": () => ({ items: [] }),
      "chat.threads.list": () => ({
        threads: [],
        trashed: [{ id: "t-1", title: "Old chat", deleted_at: "2026-12-02T09:00:00Z" }],
      }),
      "chat.threads.purge": () => ({ id: "t-1" }),
    });
    renderWithProviders(<TrashPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Old chat forever" }));
    expect(screen.getByText(/messages and files go too/)).toBeInTheDocument();
    expect(calls.some((c) => c.action === "chat.threads.purge")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "chat.threads.purge")?.body).toEqual({ id: "t-1" }),
    );
    expect(calls.some((c) => c.action === "library.trash.purge")).toBe(false);
  });
});
