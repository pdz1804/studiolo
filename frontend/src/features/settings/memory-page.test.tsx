import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { MemoryPage } from "./memory-page";

afterEach(() => vi.unstubAllGlobals());

function fact(id: string, text: string, origin: "owner" | "chat") {
  return {
    id,
    text,
    origin,
    thread_id: null,
    created: "2026-12-18T00:00:00Z",
    updated: "2026-12-18T00:00:00Z",
  };
}

describe("MemoryPage", () => {
  it("saves a fact and updates the list through the memory actions", async () => {
    const saved = fact("test-fact", "I prefer short examples", "owner");
    let facts: (typeof saved)[] = [];
    const calls = stubApi({
      "memory.list": () => ({ facts }),
      "memory.settings.get": () => ({ ask_before_remembering: true }),
      "approvals.list": () => ({ approvals: [] }),
      "memory.add": () => {
        facts = [saved];
        return saved;
      },
      "memory.forget": () => {
        facts = [];
        return { id: saved.id };
      },
    });

    renderWithProviders(<MemoryPage />);
    expect(await screen.findByText("No facts remembered yet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add a fact" }));
    fireEvent.change(screen.getByLabelText("Fact"), { target: { value: saved.text } });
    fireEvent.click(screen.getByRole("button", { name: "Save fact" }));
    expect(await screen.findByRole("button", { name: `Forget: ${saved.text}` })).toBeVisible();
    expect(calls).toContainEqual({ action: "memory.add", body: { text: saved.text } });
    fireEvent.click(screen.getByRole("button", { name: `Forget: ${saved.text}` }));
    await waitFor(() => expect(screen.queryByText(saved.text)).toBeNull());
    expect(calls).toContainEqual({ action: "memory.forget", body: { id: saved.id } });
  });

  it("searches and filters remembered facts from the server", async () => {
    const all = [
      fact("f1", "Prefers short answers with examples", "chat"),
      fact("f2", "Studies Vietnamese and English side by side", "owner"),
      fact("f3", "Weekly review is on Sunday evening", "chat"),
      fact("f4", "Works mostly in Python and TypeScript", "owner"),
    ];
    const calls = stubApi({
      "memory.list": () => ({ facts: all }),
      "memory.search": (body) => {
        const query = (body as { query: string }).query.toLowerCase();
        return { facts: all.filter((item) => item.text.toLowerCase().includes(query)) };
      },
      "memory.settings.get": () => ({ ask_before_remembering: true }),
      "approvals.list": () => ({ approvals: [] }),
    });

    renderWithProviders(<MemoryPage />);
    const list = await screen.findByRole("list", { name: "Remembered facts" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "All 4" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Added by you" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Studies Vietnamese and English side by side")).toBeVisible();
    expect(within(list).queryByText("Prefers short answers with examples")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "From chats" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Prefers short answers with examples")).toBeVisible();
    expect(within(list).queryByText("Works mostly in Python and TypeScript")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search remembered facts" }), {
      target: { value: "typescript" },
    });
    await waitFor(() =>
      expect(calls).toContainEqual({
        action: "memory.search",
        body: { query: "typescript" },
      }),
    );
    expect(await screen.findByText("Works mostly in Python and TypeScript")).toBeVisible();
    expect(screen.queryByText("Prefers short answers with examples")).toBeNull();
    expect(
      within(await screen.findByRole("list", { name: "Remembered facts" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "From chats" }));
    expect(screen.queryByRole("list", { name: "Remembered facts" })).toBeNull();
    expect(screen.getByText("No facts in this filter.")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Added by you" }));
    const filtered = await screen.findByRole("list", { name: "Remembered facts" });
    expect(within(filtered).getAllByRole("listitem")).toHaveLength(1);
    expect(within(filtered).getByText("Works mostly in Python and TypeScript")).toBeVisible();
  });

  it("asks before forgetting every fact", async () => {
    let facts = [fact("f1", "Prefers short answers with examples", "chat")];
    const calls = stubApi({
      "memory.list": () => ({ facts }),
      "memory.forget_all": () => {
        const count = facts.length;
        facts = [];
        return { count };
      },
      "memory.settings.get": () => ({ ask_before_remembering: true }),
      "approvals.list": () => ({ approvals: [] }),
    });

    renderWithProviders(<MemoryPage />);
    expect(await screen.findByText("Prefers short answers with examples")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Forget everything" }));
    expect(
      screen.getByText("Remove every remembered fact and discard pending memory requests?"),
    ).toBeVisible();
    expect(calls.some((call) => call.action === "memory.forget_all")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Forget all facts" })).toBeNull();
    expect(calls.some((call) => call.action === "memory.forget_all")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Forget everything" }));
    fireEvent.click(screen.getByRole("button", { name: "Forget all facts" }));
    await waitFor(() => expect(calls).toContainEqual({ action: "memory.forget_all", body: {} }));
    expect(await screen.findByText("No facts remembered yet.")).toBeVisible();
  });
});
