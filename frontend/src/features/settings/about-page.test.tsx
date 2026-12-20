import { screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AboutPage } from "./about-page";

afterEach(() => vi.unstubAllGlobals());

it("shows the app version, the data folder and links", async () => {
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
  const links = screen.getByRole("list", { name: "Links" });
  expect(screen.getByRole("link", { name: "GitHub repository" })).toHaveAttribute(
    "href",
    "https://github.com/pdz1804/studiolo",
  );
  expect(screen.getByRole("link", { name: "MIT license" })).toBeInTheDocument();
  expect(links).toBeInTheDocument();
});
