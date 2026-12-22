import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { ConnectPage } from "./connect-page";

const EXE = "C:\\Program Files\\Studiolo\\studiolo.exe";

const FROZEN = {
  command: EXE,
  argv: [EXE],
  install: "frozen",
  data_dir: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("ConnectPage", () => {
  it("shows a selected client with where its block goes, a check and a docs link", async () => {
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    expect(await screen.findByRole("heading", { name: "Connect an agent" })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Claude Code", level: 3 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Tested")).toBeInTheDocument();
    expect(screen.getByText("Tested on this machine")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Claude Code documentation" })).toHaveAttribute(
      "href",
      "https://code.claude.com/docs/en/mcp",
    );
    expect(screen.getByText(/read on 2026-12-22/)).toBeInTheDocument();

    const block = screen.getByRole("region", { name: "Claude Code block" });
    const parsed = JSON.parse(block.textContent ?? "");
    expect(parsed.mcpServers.studiolo.command).toBe(EXE);

    const select = screen.getByLabelText("Client");
    fireEvent.change(select, { target: { value: "codex" } });
    expect(await screen.findByRole("heading", { name: "Codex", level: 3 })).toBeInTheDocument();
    const codex = screen.getByRole("region", { name: "Codex block" }).textContent ?? "";
    expect(codex).toContain("[mcp_servers.studiolo]");
    expect(codex).toContain(JSON.stringify(EXE));
  });

  it("copies the selected block with the full install path", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    const copy = await screen.findByRole("button", { name: "Copy block" });
    fireEvent.click(copy);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(JSON.parse(copied).mcpServers.studiolo).toEqual({ command: EXE, args: ["mcp"] });
    expect(copied).toBe(screen.getByRole("region", { name: "Claude Code block" }).textContent);
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    const select = screen.getByLabelText("Client");
    fireEvent.change(select, { target: { value: "cursor" } });
    const detail = await screen.findByRole("region", { name: "Cursor" });
    expect(within(detail).getByText("Not tested here")).toBeInTheDocument();
    expect(within(detail).getByText(/not tested here$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy block" })).toBeInTheDocument();
  });

  it("shows a bookmarklet that only builds a capture link from the page address", async () => {
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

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

  it("reports a connect info error", async () => {
    stubApi({
      "system.connect.info": () => problem(400, "unavailable", "connect info unavailable"),
    });
    renderWithProviders(<ConnectPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("connect info unavailable");
  });
});
