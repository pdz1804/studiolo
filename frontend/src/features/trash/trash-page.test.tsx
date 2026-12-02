import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { TrashPage } from "./trash-page";

afterEach(() => vi.unstubAllGlobals());

const items = [
  { kind: "note", id: "n-1", title: "Old note", deleted_at: "2026-12-02T08:00:00Z" },
  { kind: "collection", id: "c-1", title: "Old shelf", deleted_at: "2026-12-02T08:05:00Z" },
];

describe("TrashPage", () => {
  it("lists every trashed item with its type", async () => {
    stubApi({ "library.trash.list": () => ({ items }) });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("Old note")).toBeInTheDocument();
    expect(screen.getByText("Old shelf")).toBeInTheDocument();
    expect(screen.getByText("Collection")).toBeInTheDocument();
  });

  it("teaches what goes here when Trash is empty", async () => {
    stubApi({ "library.trash.list": () => ({ items: [] }) });
    renderWithProviders(<TrashPage />);
    expect(await screen.findByText("Trash is empty.")).toBeInTheDocument();
  });

  it("restores an item", async () => {
    const calls = stubApi({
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
});
