import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/api-stub";
import { BrowserPage } from "./browser-page";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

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

  it("shows three numbered steps for saving a page", async () => {
    renderWithProviders(<BrowserPage />);

    const steps = await screen.findByRole("list", { name: "How it works" });
    const items = within(steps).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("1");
    expect(items[1]).toHaveTextContent("2");
    expect(items[2]).toHaveTextContent("3");
    expect(
      within(items[0] as HTMLElement).getByRole("heading", { name: "Click the bookmark" }),
    ).toBeInTheDocument();
    expect(
      within(items[1] as HTMLElement).getByRole("heading", { name: "Studiolo opens" }),
    ).toBeInTheDocument();
    expect(
      within(items[2] as HTMLElement).getByRole("heading", { name: "Press Capture" }),
    ).toBeInTheDocument();
    expect(items[2]).toHaveTextContent("Nothing is saved before this.");
  });

  it("copies the full bookmarklet source and shows it for manual copying", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    renderWithProviders(<BrowserPage />);

    const link = await screen.findByRole("link", { name: "Save to Studiolo" });
    const href = link.getAttribute("href") ?? "";
    expect(screen.getByText(href)).toHaveClass("browser-bookmarklet-source");
    expect(new URL(href).protocol).toBe("javascript:");

    fireEvent.click(screen.getByRole("button", { name: "Copy bookmarklet" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(href));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("points to the shown bookmarklet code when the clipboard fails", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    stubClipboard(writeText);
    renderWithProviders(<BrowserPage />);

    const link = await screen.findByRole("link", { name: "Save to Studiolo" });
    const href = link.getAttribute("href") ?? "";
    fireEvent.click(screen.getByRole("button", { name: "Copy bookmarklet" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Could not reach the clipboard. Select the bookmarklet code and copy it by hand.",
    );
    expect(screen.getByText(href)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy bookmarklet" })).toBeInTheDocument();
  });

  it("copies the capture link format and shows the exact format", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    renderWithProviders(<BrowserPage />);

    const format = await screen.findByText("studiolo://capture?url={url}");
    expect(format).toHaveClass("browser-code");
    fireEvent.click(screen.getByRole("button", { name: "Copy format" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("studiolo://capture?url={url}"));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("points to the shown format when the clipboard fails", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    stubClipboard(writeText);
    renderWithProviders(<BrowserPage />);

    const format = await screen.findByText("studiolo://capture?url={url}");
    fireEvent.click(screen.getByRole("button", { name: "Copy format" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Could not reach the clipboard. Select the format and copy it by hand.",
    );
    expect(format).toHaveTextContent("studiolo://capture?url={url}");
    expect(screen.getByRole("button", { name: "Copy format" })).toBeInTheDocument();
  });
});
