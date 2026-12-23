import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { StoragePage } from "./storage-page";

afterEach(() => vi.unstubAllGlobals());

const SEARCH = {
  enabled: false,
  model_ready: false,
  downloading: false,
  error: null,
  downloaded_bytes: 0,
  total_bytes: 2_000,
};

const STORAGE = {
  vault_notes: 9,
  vault_bytes: 1_100_000,
  attachments_files: 4,
  attachment_chats: 2,
  attachments_bytes: 14_900_000,
  database_bytes: 3_900_000,
};

const BACKUP = {
  path: "C:/studiolo/backups/studiolo-manual-2026-12-21.db",
  filename: "studiolo-manual-2026-12-21.db",
  size_bytes: 3_900_000,
};

function start(routes: Record<string, (body: unknown) => unknown> = {}) {
  const calls = stubApi({
    "settings.search.get": () => SEARCH,
    "settings.search.set": (body) => ({
      ...SEARCH,
      ...(body as object),
      downloading: (body as { enabled: boolean }).enabled,
      downloaded_bytes: 500,
    }),
    "settings.storage.get": () => STORAGE,
    "settings.storage.backup": () => BACKUP,
    ...routes,
  });
  renderWithProviders(<StoragePage />);
  return calls;
}

describe("StoragePage", () => {
  it("shows the storage and search page", async () => {
    start();
    expect(await screen.findByRole("heading", { name: "Storage & search" })).toBeInTheDocument();
  });

  it("turns on search by meaning and shows download progress and size", async () => {
    const calls = start();
    const toggle = await screen.findByRole("switch", { name: "Search notes by meaning" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/\(2\.0 KB\)/)).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.search.set")).toContainEqual({
        action: "settings.search.set",
        body: { enabled: true },
      }),
    );
    expect(await screen.findByText("Downloading the search model: 500 B of 2.0 KB.")).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Downloading the search model" }),
    ).toHaveAttribute("value", "500");
  });

  it("shows search by meaning is in use once the model is ready", async () => {
    start({
      "settings.search.get": () => ({ ...SEARCH, enabled: true, model_ready: true }),
    });
    expect(await screen.findByText("Keyword and meaning")).toBeInTheDocument();
    expect(screen.getByText("Search now uses")).toBeInTheDocument();
  });

  it("shows a failed download, stops polling and retries", async () => {
    let fail = true;
    const calls = start({
      "settings.search.set": (body) => {
        const enabled = (body as { enabled: boolean }).enabled;
        if (fail) return { ...SEARCH, enabled, downloading: false, error: "offline" };
        return { ...SEARCH, enabled, downloading: true, downloaded_bytes: 10 };
      },
    });
    const toggle = await screen.findByRole("switch", { name: "Search notes by meaning" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    expect(
      await screen.findByText("The search model could not be downloaded: offline."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();

    const gets = () => calls.filter((call) => call.action === "settings.search.get").length;
    const before = gets();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(gets()).toBe(before);

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.search.set")).toHaveLength(2),
    );
    expect(calls.filter((call) => call.action === "settings.search.set")).toContainEqual({
      action: "settings.search.set",
      body: { enabled: true },
    });
    expect(
      await screen.findByRole("progressbar", { name: "Downloading the search model" }),
    ).toBeVisible();
  });

  it("shows storage sizes and backs up the database", async () => {
    const calls = start();
    expect(await screen.findByText("9 Markdown files in your vault folder")).toBeInTheDocument();
    expect(screen.getByText("4 files in 2 chats")).toBeInTheDocument();
    expect(screen.getByText("1.0 MB")).toBeInTheDocument();
    expect(screen.getByText("14.2 MB")).toBeInTheDocument();
    expect(screen.getByText("3.7 MB")).toBeInTheDocument();
    expect(screen.getByText("19.0 MB used")).toBeInTheDocument();
    expect(screen.getByText("Search now uses")).toBeInTheDocument();
    expect(screen.getByText("Keyword")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back up" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.action === "settings.storage.backup")).toHaveLength(1),
    );
    expect(await screen.findByText(/Saved studiolo-manual-2026-12-21\.db/)).toBeVisible();
  });
});
