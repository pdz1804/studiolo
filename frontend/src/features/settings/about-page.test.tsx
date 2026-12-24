import { screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AboutPage } from "./about-page";

afterEach(() => vi.unstubAllGlobals());

it("shows the app version, the data folder, search state, actions and links", async () => {
  stubApi({
    "system.info": () => ({
      version: "0.5.0",
      schema_revision: "0017",
      vector_search: true,
      vector_detail: "ready",
      search_mode: "hybrid",
      embedding_model: "test-model",
      vault_path: "C:/Users/owner/Studiolo/vault",
      action_count: 42,
    }),
  });
  renderWithProviders(<AboutPage />);
  expect(await screen.findByRole("heading", { name: "About" })).toBeInTheDocument();
  expect(await screen.findByText("0.5.0")).toBeInTheDocument();
  expect(screen.getByText("C:/Users/owner/Studiolo/vault")).toBeInTheDocument();
  expect(screen.getAllByText("Keyword and meaning")).toHaveLength(1);
  expect(screen.getAllByText("ready")).toHaveLength(1);
  expect(screen.getByText("Actions")).toBeInTheDocument();
  expect(screen.getAllByText("42")).toHaveLength(1);
  const links = screen.getByRole("list", { name: "Links" });
  expect(screen.getByRole("link", { name: "GitHub repository" })).toHaveAttribute(
    "href",
    "https://github.com/pdz1804/studiolo",
  );
  expect(screen.getByRole("link", { name: "MIT license" })).toBeInTheDocument();
  expect(links).toBeInTheDocument();
});

it("shows keyword search when meaning search is off", async () => {
  stubApi({
    "system.info": () => ({
      version: "0.5.0",
      schema_revision: "0017",
      vector_search: false,
      vector_detail: "off",
      search_mode: "keyword",
      embedding_model: null,
      vault_path: "C:/Users/owner/Studiolo/vault",
      action_count: 42,
    }),
  });
  renderWithProviders(<AboutPage />);
  expect(await screen.findByText("Keyword")).toBeInTheDocument();
  expect(screen.queryByText("Keyword and meaning")).toBeNull();
});
