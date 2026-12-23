import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/api-stub";
import { BrowserPage } from "./browser-page";

afterEach(() => vi.unstubAllGlobals());

describe("BrowserPage", () => {
  it("shows the browser page with the bookmarklet", async () => {
    renderWithProviders(<BrowserPage />);
    expect(await screen.findByRole("heading", { name: "Browser" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Save from your browser", level: 3 }),
    ).toBeInTheDocument();
  });

  it("shows a bookmarklet that only builds a capture link from the page address", async () => {
    renderWithProviders(<BrowserPage />);

    const link = await screen.findByRole("link", { name: "Save to Studiolo" });
    const href = link.getAttribute("href") ?? "";
    expect(new URL(href).protocol).toBe("javascript:");
    expect(href).not.toMatch(/token|authorization|api\//i);

    const script = href.slice("javascript:".length);
    const run = (protocol: string, address: string) => {
      const page = { protocol, href: address };
      new Function("location", script)(page);
      return page.href;
    };

    expect(run("https:", "https://example.org/a?b=1&c=2#top")).toBe(
      `studiolo://capture?url=${encodeURIComponent("https://example.org/a?b=1&c=2#top")}`,
    );
    expect(run("http:", "http://example.org/plain")).toBe(
      `studiolo://capture?url=${encodeURIComponent("http://example.org/plain")}`,
    );
    expect(run("file:", "file:///C:/notes.txt")).toBe("file:///C:/notes.txt");
    expect(run("javascript:", "javascript:void(0)")).toBe("javascript:void(0)");
  });
});
