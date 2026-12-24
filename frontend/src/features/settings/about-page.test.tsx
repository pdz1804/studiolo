import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AboutPage } from "./about-page";

const INFO = {
  version: "0.5.0",
  schema_revision: "0017",
  vector_search: true,
  vector_detail: "ready",
  search_mode: "hybrid",
  embedding_model: "test-model",
  vault_path: "C:/Users/owner/Studiolo/vault",
  action_count: 42,
};

afterEach(() => vi.unstubAllGlobals());

it("shows the app version, the data folder, search state, actions and links", async () => {
  stubApi({
    "system.info": () => INFO,
    "/api/health": () => ({ status: "ok", version: "0.5.0" }),
  });
  renderWithProviders(<AboutPage />);
  expect(await screen.findByRole("heading", { name: "About" })).toBeInTheDocument();
  expect(await screen.findByText("0.5.0")).toBeInTheDocument();
  expect(screen.getByText("C:/Users/owner/Studiolo/vault")).toBeInTheDocument();
  expect(screen.getAllByText("Keyword and meaning")).toHaveLength(1);
  expect(screen.getAllByText("ready")).toHaveLength(1);
  expect(screen.getAllByText("Actions")).toHaveLength(1);
  expect(screen.getAllByText("42")).toHaveLength(1);
  const links = screen.getByRole("list", { name: "Links" });
  expect(screen.getByRole("link", { name: "GitHub repository" })).toHaveAttribute(
    "href",
    "https://github.com/pdz1804/studiolo",
  );
  expect(screen.getByRole("link", { name: "MIT license" })).toBeInTheDocument();
  expect(links).toBeInTheDocument();
});

it("shows the version, vault and search state once each", async () => {
  stubApi({
    "system.info": () => INFO,
    "/api/health": () => ({ status: "ok", version: "0.5.0" }),
  });
  renderWithProviders(<AboutPage />);

  expect(await screen.findByText("0.5.0")).toBeInTheDocument();
  expect(await screen.findByText("Running")).toBeInTheDocument();
  expect(screen.getAllByText("0.5.0")).toHaveLength(1);
  expect(screen.getAllByText("Vault folder")).toHaveLength(1);
  expect(screen.getAllByText("C:/Users/owner/Studiolo/vault")).toHaveLength(1);
  expect(screen.getAllByText("Search")).toHaveLength(1);
  expect(screen.getAllByText("Keyword and meaning")).toHaveLength(1);
  expect(screen.getAllByText("ready")).toHaveLength(1);
  expect(screen.getAllByText("Actions")).toHaveLength(1);
  expect(screen.getAllByText("42")).toHaveLength(1);
});

it("shows keyword search when meaning search is off", async () => {
  stubApi({
    "system.info": () => ({
      ...INFO,
      vector_search: false,
      vector_detail: "off",
      search_mode: "keyword",
      embedding_model: null,
    }),
    "/api/health": () => ({ status: "ok", version: "0.5.0" }),
  });
  renderWithProviders(<AboutPage />);
  expect(await screen.findByText("Keyword")).toBeInTheDocument();
  expect(screen.queryByText("Keyword and meaning")).toBeNull();
});

it("copies the vault folder path", async () => {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  stubApi({
    "system.info": () => INFO,
    "/api/health": () => ({ status: "ok", version: "0.5.0" }),
  });
  renderWithProviders(<AboutPage />);

  const copy = await screen.findByRole("button", { name: "Copy path" });
  fireEvent.click(copy);
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("C:/Users/owner/Studiolo/vault"));
});
